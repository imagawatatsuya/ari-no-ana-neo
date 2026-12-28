import { clearNovelListCache } from './novelListCache';
import { clearNovelReadCache } from './novelReadCache';

export function invalidateViews() {
  clearNovelListCache();
  clearNovelReadCache();
  delete window.__ariFastHomeRequest;
}

const channelName = 'ari-visibility-v1';
export function announceChange() {
  clearNovelListCache();
  try {
    const channel = new BroadcastChannel(channelName);
    channel.postMessage('refresh');
    channel.close();
  } catch { /* Resume checks also work without BroadcastChannel. */ }
}

export function observeVisibility(refresh: () => void) {
  let channel: BroadcastChannel | undefined;
  try {
    channel = new BroadcastChannel(channelName);
    channel.onmessage = event => { if (event.data === 'refresh') refresh(); };
  } catch { /* optional */ }
  // Browsers can emit both events during the same return to the tab.
  let resumed = false;
  let timer: number | undefined;
  const resume = () => {
    if (document.hidden) { resumed = false; return; }
    if (resumed) return;
    resumed = true;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => { resumed = false; }, 100);
    refresh();
  };
  const reset = () => { resumed = false; };
  const restore = (event: PageTransitionEvent) => { if (event.persisted) { reset(); refresh(); } };
  window.addEventListener('pagehide', reset);
  window.addEventListener('blur', reset);
  window.addEventListener('pageshow', restore);
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', resume);
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener('pagehide', reset);
    window.removeEventListener('blur', reset);
    channel?.close();
    window.removeEventListener('pageshow', restore);
    window.removeEventListener('focus', resume);
    document.removeEventListener('visibilitychange', resume);
  };
}
