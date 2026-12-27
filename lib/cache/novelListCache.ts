import type { NovelSummary } from '../../types';
import { scopedStorageKey } from '../storageKey';
import type { NovelListQueryParams } from '../../services/supabase/novelQueries';

const CACHE_KEY = scopedStorageKey('ari_novel_list_cache_v1');
export type NovelListCacheEntry = {
  fetchedAt: number;
  page: number;
  search: string;
  isRyuseigai: boolean;
  pageSize?: number;
  items: NovelSummary[];
  totalCount: number;
};

export const novelListParamsKey = (params: NovelListQueryParams): string =>
  `${params.isRyuseigai}|${params.page}|${params.search.trim()}|${params.pageSize ?? ''}`;

const entries = new Map<string, NovelListCacheEntry>();
let generation = 0;
export const listGeneration = () => generation;

export function clearNovelListCache() {
  generation++;
  entries.clear();
  try { localStorage.removeItem(CACHE_KEY); } catch { /* storage blocked */ }
}

export function readNovelListCache(params: NovelListQueryParams) {
  const key = novelListParamsKey(params);
  const entry = entries.get(key);
  if (!entry) return null;
  const age = Date.now() - entry.fetchedAt;
  if (age >= 0 && age < 30_000) return entry;
  entries.delete(key);
  return null;
}

export function writeNovelListCache(params: NovelListQueryParams, items: NovelSummary[], totalCount: number) {
  const key = novelListParamsKey(params);
  entries.delete(key);
  if (items.some(item => item.isHidden)) return;
  entries.set(key, { ...params, fetchedAt: Date.now(), items, totalCount });
  if (entries.size > 20) entries.delete(entries.keys().next().value!);
}
