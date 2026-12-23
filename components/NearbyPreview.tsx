import { useLayoutEffect, useRef } from 'react';
import { previewPointer } from './usePreviewReturn';
// Keep the preview action beside the current editing position.
export function NearbyPreview({ area, onPreview, disabled = false }: {
  area: React.RefObject<HTMLTextAreaElement | null>; onPreview: () => void; disabled?: boolean;
}) {
  const button = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const box = area.current, btn = button.current;
    if (!box || !btn) return;
    let frame = 0;
    const place = () => {
      const rect = box.getBoundingClientRect(), css = getComputedStyle(box);
      const mirror = document.createElement('div');
      for (const key of ['font', 'letterSpacing', 'lineHeight', 'padding', 'boxSizing', 'wordBreak', 'overflowWrap', 'tabSize'] as const) mirror.style[key] = css[key];
      Object.assign(mirror.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'pre-wrap', width: box.clientWidth + 'px', top: '0', left: '0' });
      mirror.textContent = box.value.slice(0, box.selectionStart);
      const marker = document.createElement('span');
      marker.textContent = '\u200b'; mirror.append(marker); document.body.append(mirror);
      const r = marker.getBoundingClientRect();
      const x = rect.left + r.left - box.scrollLeft, y = rect.top + r.top - box.scrollTop;
      mirror.remove();
      const w = btn.offsetWidth, h = btn.offsetHeight;
      const visible = document.activeElement === box;
      btn.style.visibility = visible ? 'visible' : 'hidden';
      const px = previewPointer.valid ? previewPointer.x : x;
      const py = previewPointer.valid ? previewPointer.y : y + r.height;
      btn.style.left = Math.max(8, Math.min(innerWidth - w - 8, px + 2)) + 'px';
      btn.style.top = Math.max(8, Math.min(innerHeight - h - 8, py + 4)) + 'px';
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(place); };
    const events = ['input', 'select', 'selectionchange', 'scroll', 'focus', 'blur'];
    events.forEach(e => box.addEventListener(e, schedule));
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    const observer = new ResizeObserver(schedule); observer.observe(box);
    place();
    return () => {
      cancelAnimationFrame(frame); observer.disconnect();
      events.forEach(e => box.removeEventListener(e, schedule));
      window.removeEventListener('scroll', schedule, true); window.removeEventListener('resize', schedule);
    };
  }, [area]);
  return <button ref={button} type="button" className="nearby-preview" disabled={disabled}
    aria-label="本文の近くからプレビュー" title="プレビュー（Ctrl+Enter）" onMouseDown={e => e.preventDefault()} onClick={onPreview}>プレビュー</button>;
}
