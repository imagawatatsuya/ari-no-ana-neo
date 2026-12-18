/**
 * 脚注・本文レンダラー（正: ari-no-ana-neo）
 * ari-preview-editor へは GitHub Actions で自動同期
 */
import React, { useMemo, useState, useRef, useEffect, useCallback, Fragment } from 'react';
import { createPortal } from 'react-dom';

export type FootnoteMode = 'scroll' | 'tooltip';
type AuthorIndentMode = 'none' | 'jisage' | 'raw';
type ReaderIndentMode = 'none' | 'jisage' | 'author';
export type BodyFormatter = (
  body: string,
  mode: ReaderIndentMode,
  authorIndentMode?: AuthorIndentMode,
) => string;
export type BodySegment =
  | { type: 'fragment'; text: string; charCount?: number }
  | { type: 'break'; breakCount?: number };
export type BodySegmenter = (body: string) => BodySegment[];

const passThroughBody = (body: string): string => body;

// A fragment boundary already supplies visual separation. Keep intentional
// full-width indentation intact while suppressing only boundary line feeds.
const stripFragmentBoundaryLineFeeds = (text: string): string =>
  text.replace(/^\n|\n$/gu, '');

type FootnoteRendererProps = {
  content: string;
  indentMode?: ReaderIndentMode;
  authorIndentMode?: AuthorIndentMode;
  footnoteMode?: FootnoteMode;
  /**
   * Injected by the main app so this file remains portable for the
   * ari-preview-editor sync target.
   */
  formatBody?: BodyFormatter;
  /** Optional presentation adapter. Omit it to preserve continuous reading. */
  segmentBody?: BodySegmenter;
  /** Optional reader bookmark control for fragmented reading. */
  bookmarkedFragmentIndex?: number | null;
  onBookmarkToggle?: (fragmentIndex: number) => void;
};

// =====================================================================
// 【設定】リンク化を禁止するURLパターン（正規表現リスト）
// 以下の正規表現のいずれかにマッチするURLは、リンクにならず黒文字のまま表示されます。
// =====================================================================
const BLOCKED_PATTERNS: RegExp[] = [
  /^https:\/\/(www\.)?example\.[a-z]+(\/|$)/,
  /bad-site\.com/,
  /^https:\/\/localhost/,
  /^https:\/\/192\.168\./,
  /^https:\/\/10\./,
];

// Keep consecutive U+2014/U+2015 novel-dash runs together in the rendered
// text without changing the underlying text used for copy, search, or screen readers.
const NOVEL_DASH_RUN_PATTERN = /(—{2,}|―{2,})/g;
const NOVEL_DASH_RUN_EXACT_PATTERN = /^(?:—{2,}|―{2,})$/;
const HAS_DASH_RUN = /—{2,}|―{2,}/;

const renderRubyAndDashes = (text: string, keyPrefix: string): React.ReactNode => {
  if (text.includes('｜') && text.includes('《')) {
    const parts: React.ReactNode[] = [];
    let offset = 0;
    for (const match of text.matchAll(/｜([^｜《》\r\n]+)《([^｜《》\r\n]+)》/gu)) {
      const start = match.index!;
      parts.push(renderDashes(text.slice(offset, start), keyPrefix + offset));
      parts.push(<ruby key={start}>{match[1]}<rp>（</rp><rt>{match[2]}</rt><rp>）</rp></ruby>);
      offset = start + match[0].length;
    }
    parts.push(renderDashes(text.slice(offset), keyPrefix + offset));
    return parts;
  }
  return renderDashes(text, keyPrefix);
};

const renderDashes = (text: string, keyPrefix: string): React.ReactNode => {
  if (!HAS_DASH_RUN.test(text)) return text;

  return text.split(NOVEL_DASH_RUN_PATTERN).map((part, index) => {
    if (NOVEL_DASH_RUN_EXACT_PATTERN.test(part)) {
      return (
        <span key={`${keyPrefix}-dash-${index}`} className="novel-dash-run">
          {part}
        </span>
      );
    }

    return <Fragment key={`${keyPrefix}-text-${index}`}>{part}</Fragment>;
  });
};

const renderTextWithLinks = (text: string): React.ReactNode => {
  if (!text.includes('https://')) {
    return renderRubyAndDashes(text, 'plain');
  }

  const parts = text.split(/(https:\/\/[^\s"<>]+)/g);

  return (
    <>
      {parts.map((part, index) => {
        if (part.startsWith('https://')) {
          let url = part;
          let suffix = '';
          
          const invalidSuffixRegex = /[。、.,)\]\}!?:;"'）］｝><]$/;
          
          while (url.length > 8 && invalidSuffixRegex.test(url)) {
            suffix = url.slice(-1) + suffix;
            url = url.slice(0, -1);
          }

          const isBlocked = BLOCKED_PATTERNS.some(pattern => pattern.test(url));

          if (isBlocked) {
            return (
              <Fragment key={index}>
                {url}{suffix}
              </Fragment>
            );
          }

          return (
            <Fragment key={index}>
              <a 
                href={url} 
                target="_blank" 
                rel="noopener noreferrer"
                className="body-link"
              >
                {url}
              </a>
              {suffix}
            </Fragment>
          );
        }
        return (
          <Fragment key={index}>
            {renderRubyAndDashes(part, `plain-${index}`)}
          </Fragment>
        );
      })}
    </>
  );
};

type MarginNote = { id: string; index: number; text: string };
type OpenNote = { note: MarginNote; anchor: HTMLButtonElement; slot: HTMLElement };

const marginReference = /\[~([^\s\]|:]+)(?:\|([^\]\n]+))?\]/g;

function finishHighlight(event: Event) {
  if (event.target !== event.currentTarget || (event as AnimationEvent).animationName !== 'note-highlight') return;
  const target = event.currentTarget as Element;
  target.classList.remove('note-highlight');
  target.removeEventListener('animationend', finishHighlight);
}

function highlight(target: Element | null) {
  if (!target) return;
  const group = target.closest('.footnote-container, .margin-layer, .footnote-tooltip');
  group?.querySelectorAll('.note-highlight').forEach(previous => {
    previous.classList.remove('note-highlight');
    previous.removeEventListener('animationend', finishHighlight);
  });
  target.classList.remove('note-highlight');
  target.getBoundingClientRect(); // Restart even when the same note is tapped twice.
  target.classList.add('note-highlight');
  target.addEventListener('animationend', finishHighlight);
}

function highlightSource(marker: HTMLElement) {
  const term = marker.previousElementSibling;
  highlight(term?.matches('.note-term, ruby') ? term : marker);
}

function jumpToNote(target: HTMLElement | null, back = false) {
  if (!target) return;
  target.scrollIntoView({ behavior: 'instant', block: 'center' });
  if (back) highlightSource(target);
  else highlight(target);
}

function readingArea(anchor: HTMLElement) {
  for (let parent = anchor.parentElement; parent; parent = parent.parentElement) {
    if (/^(auto|scroll)$/.test(getComputedStyle(parent).overflowY)) return parent;
  }
  return document.scrollingElement as HTMLElement;
}

function MarginRail({ notes, onVisibility }: {
  notes: MarginNote[];
  onVisibility: (visible: boolean) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const column = rail.current!;
    const container = column.parentElement!;
    const items = Array.from(column.children) as HTMLElement[];
    const layout = () => {
      onVisibility(column.offsetWidth > 0);
      if (!column.offsetWidth) return;
      const anchors = container.querySelectorAll<HTMLElement>('.margin-source');
      const top = column.getBoundingClientRect().top;
      const positions = items.map((item, i) => ({
        offset: (anchors[i]?.getBoundingClientRect().top ?? top) - top,
        height: item.offsetHeight,
      }));
      let bottom = 0;
      positions.forEach(({ offset, height }, i) => {
        const start = Math.max(bottom, offset);
        items[i].style.top = start + 'px';
        bottom = start + height + 14;
      });
      column.style.height = bottom + 'px';
    };
    const observer = new ResizeObserver(layout);
    observer.observe(container.querySelector('.article-paragraphs')!);
    items.forEach(item => observer.observe(item));
    layout();
    document.fonts.addEventListener('loadingdone', layout);
    return () => {
      observer.disconnect();
      document.fonts.removeEventListener('loadingdone', layout);
    };
  }, [notes, onVisibility]);
  return <div className="margin-rail" ref={rail}>
    {notes.map(note => <aside key={note.index} role="note" tabIndex={-1} aria-label={`傍注 ${note.index}`}>
      <b>※{note.index}</b> {renderTextWithLinks(note.text)}
    </aside>)}
  </div>;
}

function MarginLayer({ current, dismiss, close }: {
  current: OpenNote;
  dismiss: () => void;
  close: React.MutableRefObject<() => void>;
}) {
  const panel = useRef<HTMLElement>(null);
  // Older WebKit can make an inline-size container the containing block of
  // fixed descendants. Only the in-flow fallback belongs inside the article.
  const [host] = useState(() => document.createElement('div'));
  const { anchor, note, slot } = current;
  React.useLayoutEffect(() => {
    const element = panel.current!;
    document.body.append(host);
    host.classList.toggle('margin-dark', !!anchor.closest('.ryuseigai-shell'));
    element.style.removeProperty('display');
    element.classList.remove('margin-inline');
    const area = readingArea(anchor);
    const page = area === document.scrollingElement;
    const viewport = window.visualViewport;
    const original = area.scrollTop;
    const source = anchor.parentElement!;
    const relativeTop = source.getBoundingClientRect().top
      - (page ? 0 : area.getBoundingClientRect().top);
    const overflow = area.style.overflowY;
    const spacer = document.createElement('div');
    spacer.style.gridColumn = '1 / -1';
    spacer.setAttribute('aria-hidden', 'true');
    const container = anchor.closest('.footnote-container')!;
    container.append(spacer);
    let inline = false;
    let resized = false;
    let closing = false;
    let animation: Animation | undefined;
    let disposed = false;
    const slide = (out: boolean) => {
      animation = undefined;
      if (inline || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      // Clip the moving edge to the reading pane, including in the split editor.
      const frames = [
        {
          transform: 'translateX(-100%)',
          clipPath: 'inset(0 0 0 100%)',
        },
        { transform: 'translateX(0)', clipPath: 'inset(0 0 0 0)' },
      ];
      animation = element.animate(out ? frames.reverse() : frames, { duration: 250, easing: 'ease-out' });
    };

    const place = () => {
      if (disposed || closing || inline) return;
      if (!anchor.getClientRects().length || container.querySelector<HTMLElement>('.margin-rail')?.offsetWidth) {
        dismiss();
        return;
      }
      const bounds = area.getBoundingClientRect();
      const viewTop = viewport?.offsetTop ?? 0;
      const viewBottom = viewTop + (viewport?.height ?? window.innerHeight);
      const style = getComputedStyle(element);
      const top = Math.max(viewTop + (parseFloat(style.scrollPaddingTop) || 0), page ? 0 : bounds.top);
      let bottom = Math.min(viewBottom, page ? viewBottom : bounds.bottom);
      const actions = anchor.closest('.post-form')?.querySelector<HTMLElement>('.post-form-actions');
      if (actions && getComputedStyle(actions).position === 'fixed') {
        bottom = Math.min(bottom, actions.getBoundingClientRect().top);
      }
      const left = Math.max(viewport?.offsetLeft ?? 0, page ? 0 : bounds.left);
      const right = Math.min((viewport?.offsetLeft ?? 0) + (viewport?.width ?? innerWidth),
        page ? innerWidth : bounds.right);
      const lineHeight = parseFloat(getComputedStyle(source).lineHeight);
      const rect = source.getBoundingClientRect();
      const leading = Math.max(0, (lineHeight - source.getClientRects()[0].height) / 2);
      const target = area.scrollTop + rect.top - leading - top;
      const additional = target - (area.scrollHeight - area.clientHeight);
      if (additional > 0) spacer.style.height = (spacer.offsetHeight + Math.ceil(additional) + 1) + 'px';
      area.scrollTo({ top: target, behavior: 'instant' });
      const edge = Math.ceil(source.getBoundingClientRect().bottom + leading);
      const usable = bottom - edge - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) - 1;
      if (usable < 2 * parseFloat(style.lineHeight)) {
        inline = true;
        animation?.cancel();
        area.style.overflowY = overflow;
        element.classList.add('margin-inline');
        element.removeAttribute('style');
        slot.append(host);
        spacer.remove();
        return;
      }
      Object.assign(element.style, {
        top: edge + 'px', left: left + 'px', width: (right - left) + 'px', height: (bottom - edge) + 'px',
      });
      area.style.overflowY = 'hidden';
    };

    close.current = () => {
      if (closing || animation?.playState === 'running') return;
      closing = true;
      slide(true);
      if (!animation || inline) dismiss();
      else animation.onfinish = dismiss;
    };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close.current();
    };
    const resize = () => {
      resized = true;
      place();
    };
    place();
    slide(false);
    highlightSource(source);
    highlight(element.querySelector('.note-text'));
    if (!inline) element.focus({ preventScroll: true });
    const observer = new ResizeObserver(() => {
      if (container.querySelector<HTMLElement>('.margin-rail')?.offsetWidth || !anchor.getClientRects().length) dismiss();
      else place();
    });
    observer.observe(container);
    if (!page) observer.observe(area);
    window.addEventListener('resize', resize);
    viewport?.addEventListener('resize', resize);
    viewport?.addEventListener('scroll', resize);
    document.fonts.addEventListener('loadingdone', resize);
    document.addEventListener('keydown', keydown);
    return () => {
      disposed = true;
      observer.disconnect();
      animation?.cancel();
      window.removeEventListener('resize', resize);
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      document.fonts.removeEventListener('loadingdone', resize);
      document.removeEventListener('keydown', keydown);
      area.style.overflowY = overflow;
      spacer.remove();
      element.style.display = 'none';
      host.remove();
      if (anchor.isConnected && anchor.getClientRects().length) {
        const delta = source.getBoundingClientRect().top - (page ? 0 : area.getBoundingClientRect().top) - relativeTop;
        area.scrollTo({ top: resized ? area.scrollTop + delta : original, behavior: 'instant' });
        // Restore focus after React removes the portal and finishes its own focus handling.
        if (closing) queueMicrotask(() => {
          anchor.focus({ preventScroll: true });
          highlightSource(source);
        });
      }
    };
  }, [anchor, dismiss, close, host, slot]);

  const start = useRef<{ x: number; y: number; scroll: number } | null>(null);
  return createPortal(
    <aside role="note" tabIndex={-1} className="margin-layer" ref={panel} aria-label={`傍注 ${note.index}`}
      onPointerDown={event => {
        start.current = { x: event.clientX, y: event.clientY, scroll: event.currentTarget.scrollTop };
      }}
      onPointerCancel={() => { start.current = null; }}
      onClick={event => {
        if ((event.target as Element).closest('a,button') || !window.getSelection()?.isCollapsed) return;
        const down = start.current;
        if (down && down.scroll === event.currentTarget.scrollTop &&
            Math.hypot(event.clientX - down.x, event.clientY - down.y) < 8) close.current();
      }}>
      <b>※{note.index}</b> <span className="note-text">{renderTextWithLinks(note.text)}</span>
      <button type="button" onClick={() => close.current()}>閉じる</button>
    </aside>, host);
}


export const FootnoteRenderer: React.FC<FootnoteRendererProps> = React.memo(({
  content,
  indentMode = 'none',
  authorIndentMode = 'raw',
  footnoteMode = 'scroll',
  formatBody = passThroughBody,
  segmentBody,
  bookmarkedFragmentIndex = null,
  onBookmarkToggle,
}) => {
  const [activeTooltip, setActiveTooltip] = useState<{ index: number; text: string; anchor: HTMLElement } | null>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);

  React.useLayoutEffect(() => {
    const tip = tooltipRef.current;
    if (!tip || !activeTooltip) return;
    const viewport = window.visualViewport;
    const place = () => {
      const anchor = activeTooltip.anchor.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 8;
      const top = (viewport?.offsetTop ?? 0) + 8;
      const width = (viewport?.width ?? innerWidth) - 16;
      const height = (viewport?.height ?? innerHeight) - 16;
      tip.style.width = Math.min(320, width) + 'px';
      tip.style.maxHeight = height + 'px';
      tip.style.left = Math.max(left, Math.min(anchor.left, left + width - tip.offsetWidth)) + 'px';
      tip.style.top = (anchor.bottom + 6 + tip.offsetHeight <= top + height
        ? anchor.bottom + 6 : Math.max(top, anchor.top - tip.offsetHeight - 6)) + 'px';
    };
    place();
    highlight(tip.querySelector('.footnote-tooltip-body'));
    window.addEventListener('resize', place);
    viewport?.addEventListener('resize', place);
    return () => {
      window.removeEventListener('resize', place);
      viewport?.removeEventListener('resize', place);
    };
  }, [activeTooltip]);

  useEffect(() => {
    if (!activeTooltip) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (tooltipRef.current && !tooltipRef.current.contains(e.target as Node)) {
        setActiveTooltip(null);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [activeTooltip]);

  const handleFootnoteClick = useCallback((e: React.MouseEvent, footnoteIndex: number, footnoteText: string) => {
    e.preventDefault();
    if (footnoteMode === 'tooltip') {
      highlightSource(e.currentTarget.parentElement!);
      setActiveTooltip({
        index: footnoteIndex,
        text: footnoteText,
        anchor: e.currentTarget as HTMLElement,
      });
    } else {
      jumpToNote(document.getElementById(`footnote-${footnoteIndex}`));
    }
  }, [footnoteMode]);

  const root = useRef<HTMLDivElement>(null);
  const [wide, setWide] = useState(false);
  const [open, setOpen] = useState<OpenNote | null>(null);
  const closeNote = useRef<() => void>(() => {});
  const dismiss = useCallback(() => setOpen(null), []);
  React.useLayoutEffect(dismiss, [content, segmentBody, indentMode, authorIndentMode, dismiss]);

  const { mainContent, footnotes, margins } = useMemo(() => {
    if (!content) return { mainContent: '', footnotes: [], margins: [] };

    let normalizedContent = content
      .replace(/\r\n?/g, '\n')
      .replace(/［/g, '[')
      .replace(/］/g, ']')
      .replace(/＾/g, '^')
      .replace(/：/g, ':');

    const footnotesMap = new Map<string, string>();
    const footnoteOrder: string[] = [];

    const definitions = new Map<string, string>();
    const margins: MarginNote[] = [];
    const references = new Map<string, number>();
    for (const match of normalizedContent.matchAll(marginReference)) {
      const lineStart = match.index === 0 || normalizedContent[match.index! - 1] === '\n';
      if (!lineStart || match[2] || normalizedContent[match.index! + match[0].length] !== ':') {
        references.set(match[1], (references.get(match[1]) ?? 0) + 1);
      }
    }
    if (references.size) {
      normalizedContent = normalizedContent.replace(
        /^\[~([^\s\]|:]+)\]:[ \t]*(.*(?:\n(?!\[(?:\^.+?|~[^\s\]|:]+)\]:).*)*)/gm,
        (block, id, text) => {
          // One source per note. Ambiguous references stay readable as plain text.
          if (references.get(id) !== 1 || !text.trim() || definitions.has(id)) return block;
          definitions.set(id, text.trimEnd());
          return '';
        },
      );
    }
    const cleanedContent = normalizedContent.replace(
      /^\[\^(.+?)\]:\s*(.*(?:\n(?!\[\^.+?\]:).*)*)/gm,
       (_, id, text) => {
        footnotesMap.set(id.trim(), text);
        return '';
       }
    );

    for (const match of cleanedContent.matchAll(marginReference)) {
      const text = definitions.get(match[1]);
      if (text) {
        margins.push({ id: match[1], index: margins.length + 1, text });
        definitions.delete(match[1]);
      }
    }
    cleanedContent.replace(/\[\^(.+?)\]/g, (_, id) => {
      const trimmedId = id.trim();
      if (footnotesMap.has(trimmedId) && !footnoteOrder.includes(trimmedId)) {
        footnoteOrder.push(trimmedId);
      }
      return '';
    });

    const notes = footnoteOrder.map((id, index) => ({
      id,
      index: index + 1,
      text: footnotesMap.get(id) || '',
    }));

    // Footnote definitions are removed before applying jisage. This keeps the
    // footnote parser stable and ensures footnote text is never indented.
    return {
      mainContent: formatBody(cleanedContent, indentMode, authorIndentMode),
      footnotes: notes,
      margins,
    };
  }, [content, indentMode, authorIndentMode, formatBody]);

  const bodyNodes = useMemo(() => {
    const footnoteById = new Map(footnotes.map((note) => [note.id, note]));

    let marginIndex = 0;
    const renderInline = (text: string) => {
      if (!text.includes('[^') && !text.includes('[~')) {
        if (!text.includes('\n')) return renderTextWithLinks(text);
        return text.split('\n').map((line, i) => (
          <Fragment key={i}>
            {i > 0 && <br />}
            {renderTextWithLinks(line)}
          </Fragment>
        ));
      }

      const parts = text.split(/(\[\^.+?\]|\[~[^\s\]|:]+(?:\|[^\]\n]+)?\])/g);
      return parts.map((part, index) => {
        const reference = part.match(/^\[~([^\s\]|:]+)(?:\|([^\]\n]+))?\]$/);
        const note = margins[marginIndex];
        if (reference && note && reference[1] === note.id) {
          marginIndex++;
          return <span className="margin-source" key={index}>
            {reference[2] && renderRubyAndDashes(reference[2], 'source')}
            <button type="button" className="margin-anchor" aria-label={'傍注 ' + note.index}
              aria-expanded={wide ? undefined : open?.note === note}
              onClick={event => {
                const anchor = event.currentTarget;
                const rail = root.current!.querySelector<HTMLElement>('.margin-rail')!;
                if (rail.offsetWidth) {
                  const target = rail.children[note.index - 1] as HTMLElement;
                  target.focus();
                  highlight(target);
                } else if (open?.anchor === anchor) {
                  closeNote.current();
                } else if (!open) {
                  const slot = anchor.closest('p')!.nextElementSibling as HTMLElement;
                  setOpen({ note, anchor, slot });
                }
              }}>※{note.index}</button>
          </span>;
        }
        const match = part.match(/\[\^(.+?)\]/);
        if (match) {
          const footnote = footnoteById.get(match[1].trim());
          if (footnote) {
            return (
              <sup key={index} id={`footnote-ref-${footnote.index}`}>
                <a
                  href={`#footnote-${footnote.index}`}
                  className="footnote-ref-link"
                  onClick={(e) => handleFootnoteClick(e, footnote.index, footnote.text)}
                >
                  [{footnote.index}]
                </a>
              </sup>
            );
          }
        }
        // A bare marker has no explicit range. Mark the preceding short phrase,
        // preserving whole ruby runs and leaving URLs and dash runs intact.
        if (parts[index + 1]?.startsWith('[') && !part.includes('https://')) {
          const term = part.match(/[^\s、。！？「」『』｜《》—―]{1,12}[。！？]?$/u);
          if (term) return <Fragment key={index}>
            {part.slice(0, term.index).split('\n').map((line, i) =>
              <Fragment key={i}>{i > 0 && <br />}{renderTextWithLinks(line)}</Fragment>)}
            <span className="note-term">{term[0]}</span>
          </Fragment>;
        }
        if (!part.includes('\n')) {
          return <Fragment key={index}>{renderTextWithLinks(part)}</Fragment>;
        }
        return (
          <Fragment key={index}>
            {part.split('\n').map((line, i) => (
              <Fragment key={i}>
                {i > 0 && <br />}
                {renderTextWithLinks(line)}
              </Fragment>
            ))}
          </Fragment>
        );
      });
    };

    if (!segmentBody) {
      const paragraphs = mainContent.split(/\n\n+/).filter((p) => p.trim() !== '');
      return paragraphs.map((para, idx) => (
        <Fragment key={idx}>
          <p className={idx > 0 ? 'gyoukan' : undefined}>{renderInline(para)}</p>
          {margins.length > 0 && <div className="margin-slot" />}
        </Fragment>
      ));
    }

    let fragmentIndex = 0;
    return segmentBody(mainContent).map((segment, index) => {
      if (segment.type === 'break') {
        return <div key={`break-${index}`} className="reader-fragment-break" aria-hidden="true" />;
      }

      fragmentIndex += 1;
      const currentFragmentIndex = fragmentIndex;
      const isBookmarked = bookmarkedFragmentIndex === currentFragmentIndex;
      return (
        <section
          key={`fragment-${index}`}
          className="reader-fragment"
          id={`reader-fragment-${currentFragmentIndex}`}
          tabIndex={-1}
          aria-label={`本文断片 ${currentFragmentIndex}`}
        >
          <p>{renderInline(stripFragmentBoundaryLineFeeds(segment.text))}</p>
          {margins.length > 0 && <div className="margin-slot" />}
          {onBookmarkToggle ? (
            <button
              type="button"
              className={`reader-fragment-index reader-fragment-bookmark${isBookmarked ? ' is-bookmarked' : ''}`}
              data-fragment-index={currentFragmentIndex}
              aria-label={isBookmarked ? `断片 ${currentFragmentIndex} のしおりを外す` : `断片 ${currentFragmentIndex} をしおりにする`}
              aria-pressed={isBookmarked}
              onClick={() => onBookmarkToggle(currentFragmentIndex)}
            >
              {currentFragmentIndex}
            </button>
          ) : (
            <span className="reader-fragment-index" aria-hidden="true">{currentFragmentIndex}</span>
          )}
        </section>
      );
    });
  }, [
    mainContent,
    footnotes,
    margins,
    wide,
    open,
    handleFootnoteClick,
    segmentBody,
    bookmarkedFragmentIndex,
    onBookmarkToggle,
  ]);

  return (
    <div ref={root} className={margins.length ? 'footnote-container has-margins' : 'footnote-container'}>
      <div className="article-paragraphs">
        {bodyNodes}
      </div>

      {margins.length > 0 && <MarginRail notes={margins} onVisibility={setWide} />}
      {open && <MarginLayer current={open} dismiss={dismiss} close={closeNote} />}

      {/* ツールチップ表示 */}
      {activeTooltip && footnoteMode === 'tooltip' && createPortal(
        <div
          ref={tooltipRef}
          className="footnote-tooltip"
        >
          <div className="footnote-tooltip-header">
            <span>脚注 {activeTooltip.index}</span>
            <button type="button" onClick={() => {
              highlightSource(activeTooltip.anchor.parentElement!);
              setActiveTooltip(null);
            }} aria-label="閉じる">×</button>
          </div>
          <div className="footnote-tooltip-body">
            {renderTextWithLinks(activeTooltip.text)}
          </div>
        </div>, document.body
      )}
      
      {footnotes.length > 0 && (
        <div className="footnote-section">
          <p className="footnote-heading">脚注</p>
          <ol className="footnote-list">
            {footnotes.map(note => (
              <li key={note.index} id={`footnote-${note.index}`}>
                {renderTextWithLinks(note.text)}{' '}
                <a 
                  href={`#footnote-ref-${note.index}`} 
                  className="footnote-back-link"
                  onClick={(e) => {
                    e.preventDefault();
                    jumpToNote(document.getElementById(`footnote-ref-${note.index}`), true);
                  }}
                >
                  ↩
                </a>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
});
