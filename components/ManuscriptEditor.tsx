import React, { forwardRef, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { noteFields, noteReferences } from './FootnoteRenderer';
import { editNote, type Revision } from './AnnotationTools';
import './ManuscriptEditor.css';
import { changedNoteReferences, manuscriptIssues } from '../lib/manuscriptLint';
import { correctionPreview } from '../lib/noteCorrection';

type Location = { key: string; start: number; end: number };
type Origin = Location & { scroll: number };
type Props = {
  area: React.RefObject<HTMLTextAreaElement>;
  value: string;
  baseline?: string;
  apply: (revision: Revision) => void;
  setHint: (hint: string) => void;
  children: React.ReactNode;
};
export type EditorHandle = { firstIssue: () => void; reveal: (revision: Revision, scroll: number) => void };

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

// Use the native control's wrapping, including its per-line rounding. A div
// can drift by a whole row on long manuscripts. Never edit the live value.
function dividerPosition(box: HTMLTextAreaElement, prefix: string) {
  const probe = box.cloneNode(false) as HTMLTextAreaElement;
  probe.removeAttribute('id');
  probe.removeAttribute('name');
  probe.removeAttribute('maxlength');
  probe.classList.remove('manuscript-boundary');
  probe.tabIndex = -1;
  probe.setAttribute('aria-hidden', 'true');
  Object.assign(probe.style, {
    position: 'absolute', visibility: 'hidden', pointerEvents: 'none',
    top: '0', left: '0', height: '0', minHeight: '0', overflow: 'hidden',
    resize: 'none', paddingBlock: '0', border: 'none', width: getComputedStyle(box).width,
  });
  box.parentElement!.append(probe);
  try {
    // Retain fractional widths while accounting for borders and any scrollbar.
    probe.style.width = parseFloat(getComputedStyle(probe).width) + box.clientWidth - probe.clientWidth + 'px';
    const style = getComputedStyle(box);
    const padding = parseFloat(style.paddingTop);
    if (!prefix) return Math.round(padding / 2);
    probe.value = '字';
    const row = probe.scrollHeight;
    probe.value = prefix + '[';
    const headerTop = padding + probe.scrollHeight - row;
    // Measure the other side independently. Leave two pixels on each
    // side of the rule beyond the adjacent em boxes, even without a blank.
    probe.value = prefix.replace(/(?:\r?\n){1,2}$/, '');
    const previousBottom = padding + probe.scrollHeight;
    const leading = (row - parseFloat(style.fontSize)) / 2;
    const min = Math.ceil(previousBottom - leading + 2);
    const max = Math.floor(headerTop + leading - 3);
    const ideal = Math.round(headerTop - (/(?:\r?\n){2}$/.test(prefix) ? row / 2 : 0) - .5);
    // If dropping a trailing break changed wrapping, trust the measured
    // header and use its reserved top leading instead of the preceding row.
    return min > max ? Math.round(headerTop) : Math.max(min, Math.min(max, ideal));
  } finally {
    probe.remove();
  }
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
  { area, value, baseline, apply, setHint, children }, handle,
) {
  // WebKit can retain CRLF on paste; Chromium typically normalizes to LF.
  // Index exactly the string that selectionStart/setSelectionRange address.
  const [text, setText] = useState(value);
  const [acknowledged, acknowledge] = useState('');
  const [lintText, setLintText] = useState(value);
  const [composing, setComposing] = useState(false);
  const [issueIndex, setIssueIndex] = useState(0);
  useLayoutEffect(() => {
    if (composing) return;
    const timer = window.setTimeout(() => { setLintText(text); setIssueIndex(0); }, 400);
    return () => window.clearTimeout(timer);
  }, [text, composing]);
  const changes = useMemo(() => changedNoteReferences(baseline ?? '', lintText), [baseline, lintText]);
  const changeKey = JSON.stringify(changes);
  const issues = useMemo(() => manuscriptIssues(lintText), [lintText]);
  const issue = issues[issueIndex];
  function stepIssue(delta:number) {
    const index=(issueIndex+delta+issues.length)%issues.length;
    setProposal(null);
    setIssueIndex(index);
    move(issues[index].start,issues[index].end);
  }
  const [proposal, setProposal] = useState<{ before: string; after: string; edits: { start: number; end: number; replacement: string }[] } | null>(null);
  const [undo, setUndo] = useState<{ before: string; after: string } | null>(null);
  useLayoutEffect(() => { setText(area.current!.value); }, [area, value]);
  const { fields, descriptions, refs, boundary } = useMemo(() => indexManuscript(text), [text]);
  const [caret, setCaret] = useState(0);
  const [origin, setOrigin] = useState<Origin | null>(null);
  const previous = useRef(text);
  const [flash, setFlash] = useState<Location | null>(null);
  const layer = useRef<HTMLDivElement>(null);
  const ink = useRef<HTMLDivElement>(null);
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
      ink.current!.style.transform = 'translate(' + -box.scrollLeft + 'px,' + -box.scrollTop + 'px)';
      if (firstField !== undefined) {
        box.style.setProperty('--divider-y', dividerPosition(box, prefix) + 'px');
      } else {
        box.style.removeProperty('--divider-y');
      }
      box.classList.toggle('manuscript-boundary', firstField !== undefined);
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
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        draw();
        frame = requestAnimationFrame(draw);
      });
    };
    const observer = new ResizeObserver(draw);
    observer.observe(box);
    const events: [EventTarget | null, string][] = [
      [document, 'visibilitychange'], [window, 'pageshow'], [window, 'focus'],
      [window, 'resize'], [window, 'orientationchange'], [window.visualViewport, 'resize'],
      [box, 'focus'], [box, 'blur'], [document.fonts, 'loadingdone'],
    ];
    for (const [target, event] of events) target?.addEventListener(event, refresh);
    draw();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const [target, event] of events) target?.removeEventListener(event, refresh);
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
    const top=box.getBoundingClientRect().top+y-box.scrollTop;
    const inset=parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)||0;
    if (top<inset || top+height>window.innerHeight) window.scrollBy({top:top-window.innerHeight/2,behavior:'instant'});
  };

  useImperativeHandle(handle, () => ({
    firstIssue() {
      if (!issues.length || text !== lintText) { area.current?.focus(); return; }
      setIssueIndex(0);
      move(issues[0].start, issues[0].end);
      area.current?.scrollIntoView({ block: 'center' });
    },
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
    <div className="manuscript-editor" onSelect={trackSelection} onClick={trackSelection} onFocus={trackSelection}
      onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}>
      {children}
      <div ref={layer} className="manuscript-overlay" aria-hidden="true">
        <div ref={ink}>
          <div className="manuscript-glow" ref={glow} />
        </div>
      </div>
    </div>
    {issue && lintText === text && !composing && <section aria-label="原稿の照応点検" className="note-lint">
      <div role="status">{['エラー','要確認','警告'].map(level=>{
        const count=issues.filter(i=>i.severity===level).length;
        return count?<span key={level}>{level} {count}件　</span>:null;
      })}</div>
      <strong>{issue.severity}　{issue.kind}　{issueIndex + 1} / {issues.length}</strong>
      <span>{issue.message}</span>
      {issue.target && <span>本文「{issue.target}」</span>}
      {issue.name && <span>注釈名「{issue.name}」</span>}
      <div>
        {(issue.rule === 'NOTE_MATCH' || issue.rule === 'NOTE_LEGACY') && <button type="button" onClick={() => {
          const candidate = correctionPreview(text, issue.start);
          setProposal(candidate ? { before: text, ...candidate } : null);
        }}>校正候補を確認</button>}
        <button type="button" onClick={() => move(issue.start, issue.end)}>該当箇所へ</button>
        {issue.definition && issue.start !== issue.definition.start && <button type="button" onClick={() => {
          const field = issue.definition!; move(field.start, field.end);
        }}>説明欄へ</button>}
        {issues.length > 1 && <>
          <button type="button" onClick={() => stepIssue(-1)}>前の指摘</button>
          <button type="button" onClick={() => stepIssue(1)}>次の指摘</button>
        </>}
      </div>
      {proposal?.before === text && <div className="note-diff">
        <strong>変更内容</strong>
        {proposal.edits.map(e => <div key={e.start}>
          <del>{text.slice(e.start, e.end)}</del> → <ins>{e.replacement}</ins>
        </div>)}
        <p>説明文は保持します。本文の対象語に名前を合わせます。</p>
        <button type="button" onClick={() => {
          if (proposal.before !== text) return;
          setUndo({ before: text, after: proposal.after });
          apply({ text: proposal.after, start: proposal.edits[0].start, end: proposal.edits[0].start });
          setProposal(null);
        }}>編集中の原稿に適用</button>
        <button type="button" onClick={() => setProposal(null)}>閉じる</button>
      </div>}
    </section>}
    {undo?.after === text && <button type="button" onClick={() => {
      apply({ text: undo.before, start: 0, end: 0 }); setUndo(null);
    }}>直前の校正を取り消す</button>}
    {changes.length > 0 && acknowledged !== changeKey && lintText === text && !composing &&
      <section className="note-lint" aria-label="照応変更の確認">
        <strong>要確認　編集開始時からの変更</strong>
        <ul>{changes.map(change => <li key={change}>{change}</li>)}</ul>
        <button type="button" onClick={() => acknowledge(changeKey)}>確認済み</button>
      </section>}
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
