import { useLayoutEffect, useRef } from 'react';

// Only a new SPA path requests focus. A refresh, auth change, or restored tab
// must never move it. Wait for the lazy view, yielding to any other focus.
export function usePageFocus(path: string, masked: boolean) {
  const previous = useRef(path);
  useLayoutEffect(() => {
    if (previous.current === path || masked) return;
    const main = document.getElementById('main-content');
    if (!main || document.hidden) return;

    const observer = new MutationObserver(move);
    let cancelled = false;
    function disconnect() {
      cancelled = true;
      observer.disconnect();
      document.removeEventListener('focusin', finish);
      document.removeEventListener('visibilitychange', finish);
    }
    function finish() {
      previous.current = path;
      disconnect();
    }
    function move() {
      if (cancelled) return;
      if (!main?.isConnected || document.hidden || document.activeElement !== document.body) {
        finish();
        return;
      }
      if (main.querySelector('[data-route-pending]')) return;
      const heading = main.parentElement?.querySelector<HTMLElement>('h1[tabindex="-1"]');
      finish();
      if (heading) {
        heading.focus({preventScroll:true});
        if (heading.getBoundingClientRect().top < -1) window.scrollTo(0, 0);
      }
    }
    observer.observe(main, {childList:true, subtree:true});
    document.addEventListener('focusin', finish);
    document.addEventListener('visibilitychange', finish);
    // The reader resets its loading state in a layout effect on navigation.
    queueMicrotask(move);
    // Masking can interrupt the first commit of an admin route. Consume the
    // request only after the destination is ready or the user moves focus.
    return disconnect;
  }, [path, masked]);
}
