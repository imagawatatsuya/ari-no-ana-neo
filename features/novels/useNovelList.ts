import { NovelListState } from '../../types';
import {
  readNovelListCache,
  writeNovelListCache,
  novelListParamsKey,
  type NovelListCacheEntry,
} from '../../lib/cache/novelListCache';
import { fetchNovelListPage, NovelListQueryParams, type InitialHomeRpc } from '../../services/supabase/novelQueries';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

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
): { listState: NovelListState; totalCount: number; refresh: () => void } {
  const [listState, setListState] = useState<NovelListState>({ status: 'loading' });
  const [totalCount, setTotalCount] = useState(0);
  const requestIdRef = useRef(0);
  const paramsKey = novelListParamsKey(params);
  const initialMatch = params.page === 1 && !params.search.trim() && !params.isRyuseigai && params.pageSize === 20;
  const initialRpc = useRef<InitialHomeRpc | undefined>(undefined);
  const visited = useRef(false);

  // ページ切替時にペイント前へ古い一覧を消す（別ページの作品が一瞬見えるのを防ぐ）
  useLayoutEffect(() => {
    if (!enabled) return;

    const cached = readNovelListCache(params);
    if (cached) {
      setListState(stateFromCache(cached));
      setTotalCount(cached.totalCount);
    } else {
      setListState({ status: 'loading' });
    }
  }, [enabled, paramsKey]);

  useEffect(() => {
    if (!enabled) return;

    const requestId = ++requestIdRef.current;
    if (!visited.current) {
      visited.current = true;
      if (initialMatch && window.__ariFastHomeRequest) {
        initialRpc.current = window.__ariFastHomeRequest;
        delete window.__ariFastHomeRequest;
      }
    }
    const pending = initialMatch ? initialRpc.current : undefined;

    const load = async () => {
      const result = await fetchNovelListPage(params, pending);
      if (initialRpc.current === pending) initialRpc.current = undefined;
      if (requestId !== requestIdRef.current) return;

      if (result.ok) {
        writeNovelListCache(params, result.items, result.totalCount);
        if (result.totalCount === 0) {
          setListState({ status: 'empty' });
          setTotalCount(0);
        } else {
          setListState({
            status: 'success',
            items: result.items,
            totalCount: result.totalCount,
          });
          setTotalCount(result.totalCount);
        }
        return;
      }

      const cached = readNovelListCache(params);
      if (cached) {
        setListState(stateFromCache(cached));
        setTotalCount(cached.totalCount);
        return;
      }

      setListState({ status: 'error', message: result.message });
    };

    void load();
    return () => { ++requestIdRef.current; };
    // paramsKey が変わったときだけ再取得（params オブジェクト参照は毎 render で変わる）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, paramsKey]);

  const refresh = () => {
    if (!enabled) return;

    const requestId = ++requestIdRef.current;
    setListState({ status: 'loading' });

    void (async () => {
      const result = await fetchNovelListPage(params);
      if (requestId !== requestIdRef.current) return;

      if (result.ok) {
        writeNovelListCache(params, result.items, result.totalCount);
        if (result.totalCount === 0) {
          setListState({ status: 'empty' });
          setTotalCount(0);
        } else {
          setListState({
            status: 'success',
            items: result.items,
            totalCount: result.totalCount,
          });
          setTotalCount(result.totalCount);
        }
        return;
      }

      const cached = readNovelListCache(params);
      if (cached) {
        setListState(stateFromCache(cached));
        setTotalCount(cached.totalCount);
        return;
      }

      setListState({ status: 'error', message: result.message });
    })();
  };

  return { listState, totalCount, refresh };
}
