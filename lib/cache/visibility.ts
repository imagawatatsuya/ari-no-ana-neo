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
  const resume = () => { if (!document.hidden) refresh(); };
  const restore = (event: PageTransitionEvent) => { if (event.persisted) refresh(); };
  window.addEventListener('pageshow', restore);
  window.addEventListener('focus', resume);
  document.addEventListener('visibilitychange', resume);
  return () => {
    channel?.close();
    window.removeEventListener('pageshow', restore);
    window.removeEventListener('focus', resume);
    document.removeEventListener('visibilitychange', resume);
  };
}
