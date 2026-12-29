import { useLayoutEffect, useRef, useState } from 'react';

export type PreviewPoint = { x: number; y: number };

const lineFlash = new WeakMap<HTMLTextAreaElement, () => void>();

export function focusPreviewPosition(box: HTMLTextAreaElement, start: number, end: number, scroll = -1) {
  lineFlash.get(box)?.();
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
  box.scrollIntoView({ block: 'center', behavior: 'instant' });
  box.classList.add('preview-return-focus');
  // Briefly mark the current line without changing the manuscript or selection.
  const css = getComputedStyle(box);
  const mirror = document.createElement('div');
  for (const key of ['font', 'letterSpacing', 'lineHeight', 'padding', 'boxSizing', 'wordBreak', 'overflowWrap', 'tabSize'] as const) mirror.style[key] = css[key];
  const rect = box.getBoundingClientRect();
  Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', width: box.clientWidth + 'px', top: '0', left: '0' });
  mirror.textContent = box.value.slice(0, start);
  const marker = document.createElement('span');
  marker.textContent = '\u200b'; mirror.append(marker); document.body.append(mirror);
  const y = rect.top + marker.offsetTop - box.scrollTop;
  mirror.remove();
  const flash = document.createElement('div');
  Object.assign(flash.style, { position: 'fixed', pointerEvents: 'none', zIndex: '4', left: rect.left + 'px',
    top: Math.max(rect.top, y) + 'px', width: box.clientWidth + 'px', height: (parseFloat(css.lineHeight) || 22) + 'px',
    background: '#64a9ff33', borderLeft: '3px solid #287ac9', borderRadius: '3px' });
  if (y >= rect.top && y < rect.bottom) document.body.append(flash);
  // Never leave the edit-line overlay on top of the next preview.
  const clear = () => {
    flash.remove();
    box.removeEventListener('blur', clear);
    if (lineFlash.get(box) === clear) lineFlash.delete(box);
  };
  box.addEventListener('blur', clear);
  lineFlash.set(box, clear);
  window.setTimeout(clear, 1200);
  window.setTimeout(() => box.classList.remove('preview-return-focus'), 800);
}

export function usePreviewReturn(area: React.RefObject<HTMLTextAreaElement | null>, preview: boolean, openPreview?: () => void) {
  // Only carry a pointer across the preview -> edit transition in this editor.
  const pointer = useRef<PreviewPoint | null>(null);
  useLayoutEffect(() => {
    pointer.current = null;
    if (!preview) return;
    const proof=document.querySelector<HTMLElement>('.draft-proof, .post-form-panel:not([hidden])');
    if(proof){
      proof.tabIndex=-1;
      if(!proof.hasAttribute('role')){
        proof.setAttribute('role','region');
        proof.setAttribute('aria-label','原稿プレビュー');
      }
      proof.focus({preventScroll:true});
    }
    const clear = () => { pointer.current = null; };
    const track = (e: PointerEvent) => {
      pointer.current = e.pointerType === 'mouse' ? { x:e.clientX, y:e.clientY } : null;
    };
    window.addEventListener('pointerdown', track, true);
    window.addEventListener('keydown', clear, true);
    return () => {
      window.removeEventListener('pointerdown', track, true);
      window.removeEventListener('keydown', clear, true);
    };
  }, [preview]);
  const saved = useRef<{ start: number; end: number; scroll: number } | null>(null);
  const [previewPosition, setPreviewPosition] = useState<{ offset: number; marginIndex?: number } | null>(null);
  const marginIndex = useRef<number | undefined>(undefined);
  const lastEdit = useRef(false);
  const pending = useRef(false);
  const capture = () => {
    const box = area.current;
    if (box) {
      saved.current = { start: box.selectionStart, end: box.selectionEnd, scroll: box.scrollTop };
      setPreviewPosition(lastEdit.current ? { offset: box.selectionStart, marginIndex: marginIndex.current } : null);
    }
  };
  const returnAt = (position?: number, index?: number) => {
    marginIndex.current = index;
    if (position !== undefined) saved.current = { start: position, end: position, scroll: -1 };
    lastEdit.current = true;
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
    return () => lineFlash.get(box)?.();
  }, [area, preview]);
  const restore = (copy:{start:number;end:number;scroll:number;marginIndex?:number}) => {
    saved.current = {start:copy.start,end:copy.end,scroll:copy.scroll};
    marginIndex.current = copy.marginIndex;
    lastEdit.current = true;
    setPreviewPosition({offset:copy.start,marginIndex:copy.marginIndex});
  };
  return { capture, returnAt, previewPosition, restore, pointer };
}
