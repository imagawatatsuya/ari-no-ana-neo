import { NovelListState } from '../../types';
import {
  clearNovelListCache, listGeneration, readNovelListCache,
  writeNovelListCache,
  novelListParamsKey,
  type NovelListCacheEntry,
} from '../../lib/cache/novelListCache';
import { fetchNovelListPage, NovelListQueryParams, type InitialHomeRpc } from '../../services/supabase/novelQueries';
import { useLayoutEffect, useRef, useState } from 'react';

declare global {
  interface Window { __ariFastHomeRequest?: InitialHomeRpc }
}

export function finishHomePreview() {
  const shell = document.getElementById('fast-home');
  const active = document.activeElement;
  const href = active instanceof HTMLAnchorElement && shell?.contains(active) ? active.getAttribute('href') : null;
  document.documentElement.removeAttribute('data-fast-home');
  shell?.remove();
  if (href) {
    const replacement = Array.from(document.querySelectorAll<HTMLElement>('#root a, #root [data-home-work-href]'))
      .find((link) => (link.getAttribute('href') ?? link.getAttribute('data-home-work-href')) === href);
    replacement?.focus({ preventScroll: true });
  }
}

export { novelListParamsKey } from '../../lib/cache/novelListCache';

const stateFromCache = (cached: NovelListCacheEntry): NovelListState =>
  cached.totalCount === 0
    ? { status: 'empty' }
    : {
        status: 'success',
        items: cached.items,
        totalCount: cached.totalCount,
        stale: true,
      };

export function useNovelList(
  enabled: boolean,
  params: NovelListQueryParams,
  revision: number,
): { listState: NovelListState; totalCount: number; refresh: () => void } {
  const [listState, setListState] = useState<NovelListState>({ status: 'loading' });
  const [totalCount, setTotalCount] = useState(0);
  const [retry, setRetry] = useState(0);
  const paramsKey = novelListParamsKey(params);
  const initial = useRef<{ generation: number; request?: InitialHomeRpc }>();

  useLayoutEffect(() => {
    let cancelled = false;
    const generation = listGeneration();
    const current = () => !cancelled && generation === listGeneration();
    const cached = enabled && readNovelListCache(params);
    setListState(cached ? stateFromCache(cached) : { status: 'loading' });
    setTotalCount(cached ? cached.totalCount : 0);
    if (!enabled) return;

    const home = params.page === 1 && !params.search.trim() && !params.isRyuseigai && params.pageSize === 20;
    if (!initial.current) {
      initial.current = { generation, request: home ? window.__ariFastHomeRequest : undefined };
      if (home) delete window.__ariFastHomeRequest;
    }
    const pending = home && initial.current.generation === generation ? initial.current.request : undefined;
    const fail = () => {
      if (!current()) return;
      clearNovelListCache();
      setTotalCount(0);
      setListState({ status: 'error', message: '一覧の取得に失敗しました。もう一度お試しください。' });
    };
    void fetchNovelListPage(params, pending).then(result => {
      if (!current()) return;
      if (!result.ok) return fail();
      writeNovelListCache(params, result.items, result.totalCount);
      setTotalCount(result.totalCount);
      setListState(result.totalCount ? { status: 'success', items: result.items, totalCount: result.totalCount } : { status: 'empty' });
    }).catch(fail).finally(() => {
      if (initial.current?.request === pending) initial.current = { generation };
    });
    return () => { cancelled = true; };
  }, [enabled, paramsKey, revision, retry]);

  return { listState, totalCount, refresh: () => setRetry(value => value + 1) };
}
