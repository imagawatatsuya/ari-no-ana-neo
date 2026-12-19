import React, { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { noteFields, noteReferences } from './FootnoteRenderer';
import { editNote, type Revision } from './AnnotationTools';
import './ManuscriptEditor.css';

type Location = { key: string; start: number; end: number };
type Origin = Location & { scroll: number };
type Props = {
  area: React.RefObject<HTMLTextAreaElement>;
  value: string;
  apply: (revision: Revision) => void;
  setHint: (hint: string) => void;
  children: React.ReactNode;
};
export type EditorHandle = { reveal: (revision: Revision, scroll: number) => void };

function indexManuscript(text: string) {
  const fields = noteFields(text);
  const boundary = fields[0]?.start ?? text.length;
  const refs = noteReferences(text.slice(0, boundary));
  // As in the reader, prefer the first non-empty definition of each kind and name.
  const descriptions = new Map<string, Location>();
  const filled = new Set<string>();
  fields.forEach((field, i) => {
    if (!filled.has(field.key)) {
      const hasText = !!text.slice(field.end, fields[i + 1]?.start).trim();
      if (hasText || !descriptions.has(field.key)) descriptions.set(field.key, field);
      if (hasText) filled.add(field.key);
    }
  });
  return { fields, descriptions, refs, boundary };
}

// An edit before the source shifts it. An edit crossing it invalidates the
// remembered occurrence, so a deleted source cannot point at unrelated text.
function shiftOrigin(origin: Origin, previous: string, next: string) {
  if (previous.slice(0, origin.end) === next.slice(0, origin.end)) return origin;
  const shift = next.length - previous.length;
  if (origin.start + shift < 0 || previous.slice(origin.start) !== next.slice(origin.start + shift)) return null;
  return { ...origin, start: origin.start + shift, end: origin.end + shift };
}

// Native textarea line wrapping depends on its actual scrollbar, zoom and font.
// Measure a temporary, non-interactive copy. Only paint rectangles over the editor.
function measure(area: HTMLTextAreaElement, start: number, end: number) {
  const mirror = document.createElement('div');
  const style = getComputedStyle(area);
  Object.assign(mirror.style, {
    position: 'fixed', visibility: 'hidden', pointerEvents: 'none', top: '0', left: '0',
    boxSizing: 'border-box', width: area.clientWidth + 'px', padding: style.padding,
    font: style.font, fontSize: style.fontSize, fontFamily: style.fontFamily,
    fontWeight: style.fontWeight, lineHeight: style.lineHeight, letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing, whiteSpace: 'pre-wrap', overflowWrap: 'break-word',
    wordBreak: style.wordBreak, tabSize: style.tabSize, lineBreak: style.lineBreak,
  });
  const text = document.createTextNode(area.value + '\u200b');
  mirror.append(text);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    range.setStart(text, start);
    range.setEnd(text, Math.max(start + 1, end));
    const base = mirror.getBoundingClientRect();
    const rects = Array.from(range.getClientRects(), r => ({
      left: r.left - base.left, top: r.top - base.top, width: r.width, height: r.height,
    }));
    const first = rects[0];
    const height = parseFloat(style.lineHeight);
    return { rects, height, y: first ? first.top - (height - first.height) / 2 : 0 };
  } finally {
    mirror.remove();
  }
}

export const ManuscriptEditor = forwardRef<EditorHandle, Props>(function ManuscriptEditor(
  { area, value, apply, setHint, children }, handle,
) {
  // WebKit can retain CRLF on paste; Chromium typically normalizes to LF.
  // Index exactly the string that selectionStart/setSelectionRange address.
  const [text, setText] = useState(value);
  useLayoutEffect(() => { setText(area.current!.value); }, [area, value]);
  const { fields, descriptions, refs, boundary } = useMemo(() => indexManuscript(text), [text]);
  const [caret, setCaret] = useState(0);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const previous = useRef(text);
  const [flash, setFlash] = useState<Location | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
  const line = useRef<HTMLDivElement>(null);
  const glow = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const old = previous.current;
    previous.current = text;
    setOrigin(last => last && shiftOrigin(last, old, text));
    setFlash(null);
    setCaret(area.current!.selectionStart);
  }, [area, text]);

  useLayoutEffect(() => {
    const box = area.current!;
    const track = () => setCaret(box.selectionStart);
    const scroll = () => {
      ink.current!.style.transform = 'translate(' + -box.scrollLeft + 'px,' + -box.scrollTop + 'px)';
    };
    scroll();
    box.addEventListener('scroll', scroll);
    box.addEventListener('select', track);
    box.addEventListener('selectionchange', track);
    return () => {
      box.removeEventListener('scroll', scroll);
      box.removeEventListener('select', track);
      box.removeEventListener('selectionchange', track);
    };
  }, [area]);

  useLayoutEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1000);
    return () => window.clearTimeout(timer);
  }, [flash]);

  const firstField = fields[0]?.start;
  const prefix = firstField === undefined ? '' : text.slice(0, firstField);
  useLayoutEffect(() => {
    const box = area.current!;
    const draw = () => {
      if (!box.clientWidth) return;
      Object.assign(layer.current!.style, {
        left: box.clientLeft + 'px', top: box.clientTop + 'px',
        width: box.clientWidth + 'px', height: box.clientHeight + 'px',
      });
      if (line.current && firstField !== undefined) {
        const { y, height } = measure(box, firstField, firstField + 1);
        const offset = /(?:\r?\n){2}$/.test(prefix) ? height / 2 : 0;
        line.current.style.top = Math.round(y - offset) + 'px';
      }
      const paint = glow.current!;
      paint.replaceChildren();
      if (flash && flash.end <= box.value.length) {
        for (const rect of measure(box, flash.start, flash.end).rects) {
          const mark = document.createElement('span');
          Object.assign(mark.style, {
            left: rect.left + 'px', top: rect.top + 'px',
            width: rect.width + 'px', height: rect.height + 'px',
          });
          paint.append(mark);
        }
      }
    };
    const observer = new ResizeObserver(draw);
    observer.observe(box);
    document.fonts?.addEventListener('loadingdone', draw);
    draw();
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', draw);
    };
  }, [area, firstField, prefix, flash]);

  const move = (start: number, end: number, target?: Location, scroll?: number) => {
    const box = area.current!;
    box.focus({ preventScroll: true });
    box.setSelectionRange(start, end);
    const { y, height } = measure(box, start, start);
    if (scroll !== undefined) box.scrollTop = scroll;
    if (y < box.scrollTop || y + height > box.scrollTop + box.clientHeight) {
      box.scrollTop = y - box.clientHeight / 2;
    }
    setCaret(start);
    setFlash(target ? { ...target } : null);
    box.scrollIntoView({ block: 'nearest' });
  };

  useImperativeHandle(handle, () => ({
    reveal(change, scroll) {
      const source = refs.find(r => r.start === change.origin);
      const field = fields.find(f => f.end === change.start || f.start === change.start);
      setOrigin(source ? { ...source, scroll } : null);
      move(change.start, change.end, field ?? refs.find(r => r.start === change.start));
    },
  }));

  const inNotes = caret >= boundary && fields.length > 0;
  const field = inNotes ? fields.find((_, i) => caret < (fields[i + 1]?.start ?? Infinity)) : undefined;
  // A return address only applies while editing the description we jumped to.
  // Entering another field manually starts a fresh visit.
  useLayoutEffect(() => {
    if (origin && field?.key !== origin.key) setOrigin(null);
  }, [field, origin]);
  const ref = inNotes ? undefined : refs.find(r => r.start <= caret && caret <= r.end);
  const key = field?.key ?? ref?.key;
  const matches = key ? refs.filter(r => r.key === key) : [];
  const description = key ? descriptions.get(key) : undefined;
  const remembered = origin?.key === key ? matches.find(r => r.start === origin?.start) : undefined;
  const current = ref ?? remembered ?? matches[0];
  const index = matches.indexOf(current);
  const label = current?.label ?? key?.slice(1) ?? '';
  const short = Array.from(label.slice(0, 30)).slice(0, 14).join('');
  const name = short === label ? short : short + '…';
  const goToBody = (i: number) => {
    const target = matches[i];
    setHint('');
    move(target.end, target.end, target, target === remembered ? origin?.scroll : undefined);
    setOrigin(null);
  };
  const goToField = () => {
    if (!ref) return;
    if (!description) {
      apply(editNote(text, { start: ref.start, end: ref.end, addKey: ref.key }));
      return;
    }
    setHint('');
    setOrigin({ ...ref, scroll: area.current!.scrollTop });
    move(description.end, description.end, description);
  };
  const trackSelection = () => setCaret(area.current!.selectionStart);

  return <>
    <div className="manuscript-editor" onSelect={trackSelection} onClick={trackSelection} onFocus={trackSelection}>
      {children}
      <div ref={layer} className="manuscript-overlay" aria-hidden="true">
        <div ref={ink}>
          {firstField !== undefined && <div className="manuscript-boundary" ref={line} />}
          <div className="manuscript-glow" ref={glow} />
        </div>
      </div>
    </div>
    {(refs.length > 0 || fields.length > 0) &&
      <div className="note-navigation" role="group" aria-label="本文と注釈の移動"
        onMouseDown={event => event.preventDefault()}>
        {ref && <button type="button" className="classic-button" onClick={goToField}>
          {description ? '「' + name + '」の説明へ' : '「' + name + '」の説明欄を追加'}
        </button>}
        {field && current && <button type="button" className="classic-button" onClick={() => goToBody(index)}>
          本文の「{name}」へ
        </button>}
        {field && !current && <span>{name ? '本文に対応する箇所がありません。' : '説明する言葉を入力してください。'}</span>}
        {matches.length > 1 && <>
          <span>{index + 1}/{matches.length}</span>
          <button type="button" className="classic-button" onClick={() => goToBody((index + matches.length - 1) % matches.length)}>前</button>
          <button type="button" className="classic-button" onClick={() => goToBody((index + 1) % matches.length)}>次</button>
        </>}
        <button type="button" className="classic-button" onClick={() => {
          setOrigin(null);
          setHint('');
          move(text.length, text.length);
        }}>原稿末尾へ</button>
      </div>}
  </>;
});
