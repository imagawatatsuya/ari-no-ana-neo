import { useLayoutEffect, useRef } from 'react';
import type { PreviewPoint } from './usePreviewReturn';

// Mirror the full line wrapping, including characters after the caret.
function caretPoint(box: HTMLTextAreaElement, rect: DOMRect) {
  const css = getComputedStyle(box);
  const mirror = document.createElement('div');
  for (const key of ['font', 'letterSpacing', 'lineHeight', 'padding', 'wordBreak', 'overflowWrap', 'tabSize', 'lineBreak', 'textIndent', 'whiteSpace'] as const)
    mirror.style[key] = css[key];
  Object.assign(mirror.style, { position:'fixed', visibility:'hidden', boxSizing:'border-box',
    width:box.clientWidth+'px', top:'0', left:'0', pointerEvents:'none' });
  const offset = box.selectionDirection === 'backward' ? box.selectionStart : box.selectionEnd;
  const text = document.createTextNode(box.value+'\u200b');
  mirror.append(text);
  document.body.append(mirror);
  const range = document.createRange();
  range.setStart(text, offset);
  range.setEnd(text, offset + 1);
  const r = range.getBoundingClientRect();
  // Look for unused space at the ends of visible lines. Limit the range
  // to avoid collecting thousands of rectangles on a long manuscript.
  const start = Math.max(0,offset-2048), end = Math.min(text.length,offset+2048);
  range.setStart(text,start);
  range.setEnd(text,end);
  const lines = Array.from(range.getClientRects(), line => ({
    left:rect.left + box.clientLeft + line.left - box.scrollLeft,
    right:rect.left + box.clientLeft + line.right - box.scrollLeft,
    top:rect.top + box.clientTop + line.top - box.scrollTop,
    bottom:rect.top + box.clientTop + line.bottom - box.scrollTop,
  })).filter(line=>line.bottom>=rect.top && line.top<=rect.bottom);
  mirror.remove();
  return { lines, x:rect.left + box.clientLeft + r.left - box.scrollLeft,
    y:rect.top + box.clientTop + r.top + r.height/2 - box.scrollTop };
}

export function NearbyPreview({ area, pointer, onPreview, disabled = false }: {
  area: React.RefObject<HTMLTextAreaElement | null>; pointer: React.RefObject<PreviewPoint | null>;
  onPreview: () => void; disabled?: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const box = area.current, btn = button.current;
    if (!box || !btn) return;
    let point = pointer.current;
    let frame = 0, composing = false, pinned = false;
    const viewport = window.visualViewport;
    const place = () => {
      frame = 0;
      const focused = document.activeElement;
      const rect = box.getBoundingClientRect();
      const left = (viewport?.offsetLeft ?? 0) + 6, top = (viewport?.offsetTop ?? 0) + 6;
      const right = left + (viewport?.width ?? innerWidth) - 12;
      const bottom = top + (viewport?.height ?? innerHeight) - 12;
      if ((focused !== box && focused !== btn) || composing || !rect.width || rect.bottom < top || rect.top > bottom) {
        btn.style.visibility = 'hidden';
        return;
      }
      if ((pinned || focused === btn) && btn.style.visibility === 'visible') return;
      const w = btn.offsetWidth, h = btn.offsetHeight;
      const caret = caretPoint(box,rect);
      const {x,y} = point ?? caret;
      const clamp = (value:number, min:number, max:number) => Math.max(min, Math.min(max,value));
      const row = clamp(y, Math.max(top,rect.top), Math.min(bottom,rect.bottom));
      const col = clamp(x+5,left,right-w);
      const mid = clamp(row-h/2,top,bottom-h);
      // Prefer free margins. Keep clear of other controls and selected text.
      const available = ([a,b]:number[]) => a>=left && b>=top && a+w<=right && b+h<=bottom &&
        ![a+2,a+w/2,a+w-2].some(u=>[b+2,b+h/2,b+h-2].some(v=>document.elementsFromPoint(u,v).some(el=>
          el!==btn && el!==box && el.matches('button,textarea,input,select,a,summary,.annotation-hint,label,[role="status"]'))));
      const distance = ([a,b]:number[])=>Math.hypot(a+w/2-x,b+h/2-row);
      const gap = Math.max(20,parseFloat(getComputedStyle(box).lineHeight)||0);
      const margins = [[rect.right+5,mid], [rect.left-w-5,mid], [col,rect.bottom+5], [col,rect.top-h-5]]
        .sort((a,b)=>distance(a)-distance(b)).find(available);
      // On narrow screens keep the active line clear. Prefer the side away
      // from the selection, even when its active end is at the top.
      const nearby = [[col,row+gap],[col,row-gap-h]];
      if (box.selectionDirection==='backward') nearby.reverse();
      const lineEnds = caret.lines.map(line=>[Math.max(line.right+8,Math.min(col,rect.right-w-20)),(line.top+line.bottom-h)/2])
        .filter(([a,b])=>a+w<=rect.right-16 && b>rect.top && b+h<rect.bottom &&
          !caret.lines.some(line=>line.bottom>b-2 && line.top<b+h+2 && line.right>a-4 && line.left<a+w+4));
      if (margins) lineEnds.push(margins);
      const [a,b] = lineEnds.sort((a,b)=>distance(a)-distance(b)).find(available)
        ?? nearby.find(available) ?? [col,clamp(row-gap-h,top,bottom-h)];
      btn.style.left = a+'px';
      btn.style.top = b+'px';
      btn.style.visibility = 'visible';
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    const follow = () => { point = null; pinned = false; schedule(); };
    const press = (e:PointerEvent) => {
      pinned = false;
      point = e.pointerType==='mouse' ? {x:e.clientX,y:e.clientY} : null;
      schedule();
    };
    const pin = () => { pinned=true; };
    const leave = () => { pinned=false; schedule(); };
    const start = () => { composing=true; follow(); };
    const end = () => { composing=false; follow(); };
    const listeners = new AbortController();
    const opt = {signal:listeners.signal};
    box.addEventListener('pointerdown',press,opt);
    box.addEventListener('compositionstart',start,opt);
    box.addEventListener('compositionend',end,opt);
    for (const event of ['keydown','input','scroll','blur']) box.addEventListener(event,follow,opt);
    for (const event of ['select','selectionchange','focus']) box.addEventListener(event,schedule,opt);
    btn.addEventListener('pointerenter',pin,opt);
    btn.addEventListener('pointerleave',leave,opt);
    btn.addEventListener('blur',follow,opt);
    window.addEventListener('scroll',follow,{...opt,capture:true});
    window.addEventListener('resize',follow,opt);
    viewport?.addEventListener('resize',follow,opt);
    viewport?.addEventListener('scroll',follow,opt);
    const observer = new ResizeObserver(schedule);
    // Status and validation rows can change the editor's offset without resizing it.
    const panel = box.closest('.draft-editor, .article-editor, .admin-editor-row, .post-form');
    if (panel) observer.observe(panel);
    observer.observe(box);
    place();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); listeners.abort(); };
  }, [area,pointer]);
  return <button ref={button} type="button" className="nearby-preview" disabled={disabled}
    aria-label="本文の近くからプレビュー" title="プレビュー（Ctrl+Enter）" onMouseDown={e => e.preventDefault()} onClick={onPreview}>プレビュー</button>;
}
