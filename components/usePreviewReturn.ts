import { useLayoutEffect, useRef } from 'react';

export function focusPreviewPosition(box: HTMLTextAreaElement, start: number, end: number, scroll = -1) {
  box.focus({ preventScroll: true });
  box.setSelectionRange(start, end);
  if (scroll >= 0) box.scrollTop = scroll;
  else {
    const mirror = document.createElement('div');
    const css = getComputedStyle(box);
    for (const key of ['font', 'letterSpacing', 'lineHeight', 'padding', 'border', 'boxSizing', 'wordBreak', 'overflowWrap', 'tabSize'] as const) mirror.style[key] = css[key];
    Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', width: box.clientWidth + 'px', top: '0', left: '0' });
    mirror.textContent = box.value.slice(0, start);
    const marker = document.createElement('span');
    marker.textContent = '\u200b';
    mirror.append(marker);
    document.body.append(mirror);
    box.scrollTop = Math.max(0, marker.offsetTop - box.clientHeight / 2);
    mirror.remove();
  }
  box.scrollIntoView({ block: 'nearest', behavior: 'instant' });
  box.classList.add('preview-return-focus');
  window.setTimeout(() => box.classList.remove('preview-return-focus'), 800);
}

export function usePreviewReturn(area: React.RefObject<HTMLTextAreaElement | null>, preview: boolean, openPreview?: () => void) {
  const saved = useRef<{ start: number; end: number; scroll: number } | null>(null);
  const pending = useRef(false);
  const capture = () => {
    const box = area.current;
    if (box) saved.current = { start: box.selectionStart, end: box.selectionEnd, scroll: box.scrollTop };
  };
  const returnAt = (position?: number) => {
    if (position !== undefined) saved.current = { start: position, end: position, scroll: -1 };
    pending.current = true;
  };
  useLayoutEffect(() => {
    if (preview || !openPreview) return;
    const box = area.current;
    const key = (event: KeyboardEvent) => {
      if (!event.isComposing && !event.defaultPrevented && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
        event.preventDefault();
        capture();
        openPreview();
      }
    };
    box?.addEventListener('keydown', key);
    return () => box?.removeEventListener('keydown', key);
  });
  useLayoutEffect(() => {
    if (preview || !pending.current || !area.current) return;
    pending.current = false;
    const box = area.current;
    const state = saved.current;
    if (!state) return;
    focusPreviewPosition(box, state.start, state.end, state.scroll);
  }, [area, preview]);
  return { capture, returnAt };
}
