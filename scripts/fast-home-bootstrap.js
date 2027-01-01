/* Built inline with a per-build CSP hash. No dependencies or persistent storage. */
(() => {
  const c = __FAST_HOME_CONFIG__;
  if (location.pathname !== '/' || location.search || (location.hash && location.hash !== '#main-content')) return;
  const doc = document.documentElement;
  doc.setAttribute('data-fast-home', '');
  const loading = setTimeout(() => {
    const status = document.getElementById('fast-home-status');
    if (status && doc.hasAttribute('data-fast-home')) status.textContent = '作品一覧を読み込んでいます……';
  }, 300);
  const controller = new AbortController();
  const headers = { apikey: c.key, 'Content-Type': 'application/json' };
  if (c.legacy) headers.Authorization = 'Bearer ' + c.key;
  const paint = (result) => {
    if (!doc.hasAttribute('data-fast-home')) return;
    const list = document.getElementById('fast-home-list');
    const status = document.getElementById('fast-home-status');
    if (!list || !status) return;
    if (result.error) {
      status.textContent = '作品一覧を取得できませんでした。';
      return;
    }
    const fragment = document.createDocumentFragment();
    for (const row of result.data) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = '/read/' + encodeURIComponent(row.id);
      link.textContent = row.title;
      item.appendChild(link);
      fragment.appendChild(item);
    }
    list.replaceChildren(fragment);
    status.textContent = result.data.length ? '' : '投稿がありません。';
  };
  const request = fetch(c.endpoint, {
    method: 'POST', headers, credentials: 'omit', redirect: 'error', cache: 'no-store',
    body: JSON.stringify({ p_offset: 0, p_limit: 20, p_search: null, p_is_ryuseigai: false }),
    signal: controller.signal,
  }).then(async (response) => {
    const value = await response.json();
    if (!response.ok) return { data: null, error: {
      code: typeof value?.code === 'string' ? value.code : '',
      message: typeof value?.message === 'string' ? value.message : '作品一覧の取得に失敗しました。',
    } };
    if (!Array.isArray(value) || value.length > 20 || value.some((r) => !r ||
      typeof r.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(r.id) ||
      typeof r.title !== 'string' || !Number.isFinite(Number(r.total_count)))) {
      throw new Error('Invalid public list');
    }
    return { data: value, error: null };
  }).catch(() => ({ data: null, error: { code: '', message: '作品一覧の取得に失敗しました。' } }));
  window.__ariFastHomeRequest = request;
  let channel;
  const discard = () => {
    clearTimeout(loading);
    controller.abort();
    channel?.close();
    doc.removeAttribute('data-fast-home');
    document.getElementById('fast-home-list')?.replaceChildren();
    delete window.__ariFastHomeRequest;
  };
  try {
    channel = new BroadcastChannel('ari-visibility-v1');
    channel.onmessage = event => { if (event.data === 'refresh') discard(); };
    const mounted = new MutationObserver(() => {
      if (!doc.hasAttribute('data-fast-home')) { channel.close(); mounted.disconnect(); }
    });
    mounted.observe(doc, {attributes:true,attributeFilter:['data-fast-home']});
  } catch { /* optional */ }
  void request.then((result) => {
    clearTimeout(loading);
    if (!doc.hasAttribute('data-fast-home')) return;
    if (document.getElementById('fast-home-list')) return paint(result);
    // DOMContentLoaded waits for deferred modules; never tie early paint to it.
    const observer = new MutationObserver(() => {
      if (!document.getElementById('fast-home-list')) return;
      observer.disconnect();
      paint(result);
    });
    observer.observe(doc, { subtree: true, childList: true });
  });
  addEventListener('pagehide', discard, { once: true });
})();
