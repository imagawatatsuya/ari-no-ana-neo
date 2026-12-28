import { scopedStorageKey } from '../storageKey';
import type { NovelListQueryParams } from '../../services/supabase/novelQueries';

const CACHE_KEY = scopedStorageKey('ari_novel_list_cache_v1');
export const novelListParamsKey = (params: NovelListQueryParams): string =>
  `${params.isRyuseigai}|${params.page}|${params.search.trim()}|${params.pageSize ?? ''}`;

let generation = 0;
export const listGeneration = () => generation;

export function clearNovelListCache() {
  generation++;
  try { localStorage.removeItem(CACHE_KEY); } catch { /* storage blocked */ }
}
