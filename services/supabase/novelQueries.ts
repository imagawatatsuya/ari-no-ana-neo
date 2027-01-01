import { profileFields } from '../../lib/authorProfile';
import { LIST_COMMENT_COLUMNS, LIST_NOVEL_COLUMNS, READ_COMMENT_COLUMNS, READ_NOVEL_COLUMNS } from '../../features/novels/novelSummaries';
import { evictNovelReadCache, novelReadCacheRevision } from '../../lib/cache/novelReadCache';
import { publicReader, supabase as adminClient } from '../supabaseClient';
import { normalizeAuthorIndentMode, type Comment, type Novel, type NovelSummary } from '../../types';

export const NOVELS_PER_PAGE = 20;
export const RYUSEIGAI_LIST_LIMIT = 100;

export type NovelListQueryParams = {
  page: number;
  search: string;
  isRyuseigai: boolean;
  pageSize?: number;
};

export type NovelListFetchResult =
  | { ok: true; items: NovelSummary[]; totalCount: number }
  | { ok: false; message: string };

type RpcRow = {
  id: string;
  title: string;
  author: string;
  trip: string | null;
  date: string;
  view_count: number;
  comment_count: number | string;
  vote_count?: number | string;
  vote_sum: number | string;
  total_count: number | string;
};

const mapRpcRow = (row: RpcRow, isRyuseigai: boolean): NovelSummary => {
  const commentCount = Number(row.comment_count) || 0;
  const voteCount = row.vote_count == null ? commentCount : Number(row.vote_count) || 0;
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    trip: row.trip ?? undefined,
    date: row.date,
    viewCount: row.view_count ? Number(row.view_count) : 0,
    commentCount,
    voteCount,
    voteSum: Number(row.vote_sum) || 0,
    isRyuseigai,
    isHidden: false,
  };
};

export type InitialHomeRpc = Promise<{
  data: RpcRow[] | null;
  error: { code?: string; message: string } | null;
}>;

/** RPC で一覧を1回取得。未デプロイ時は最適化フォールバックへ */
export async function fetchNovelListPage(params: NovelListQueryParams, initialRpc?: InitialHomeRpc): Promise<NovelListFetchResult> {
  const supabase = publicReader;
  if (!supabase) {
    return { ok: false, message: 'Supabase が設定されていません。' };
  }

  const pageSize = params.pageSize ?? NOVELS_PER_PAGE;
  const offset = (params.page - 1) * pageSize;
  const trimmed = params.search.trim();

  const rpcResult = await (initialRpc ?? supabase.rpc('list_public_novels', {
    p_offset: offset,
    p_limit: pageSize,
    p_search: trimmed || null,
    p_is_ryuseigai: params.isRyuseigai,
  }));

  if (!rpcResult.error && rpcResult.data) {
    const rows = rpcResult.data as RpcRow[];
    const totalCount = rows.length > 0 ? Number(rows[0].total_count) || 0 : 0;
    return {
      ok: true,
      items: rows.map((row) => mapRpcRow(row, params.isRyuseigai)),
      totalCount,
    };
  }

  // RPC 未適用（関数不存在など）の場合のみフォールバック
  const rpcMissing =
    rpcResult.error?.code === 'PGRST202' ||
    rpcResult.error?.message?.includes('list_public_novels') ||
    rpcResult.error?.message?.includes('Could not find the function');

  if (!rpcMissing) {
    return {
      ok: false,
      message: rpcResult.error?.message ?? '一覧の取得に失敗しました。',
    };
  }

  return fetchNovelListPageFallback(params);
}

async function fetchNovelListPageFallback(params: NovelListQueryParams): Promise<NovelListFetchResult> {
  const supabase = publicReader;
  if (!supabase) {
    return { ok: false, message: 'Supabase が設定されていません。' };
  }

  const pageSize = params.pageSize ?? NOVELS_PER_PAGE;
  const from = (params.page - 1) * pageSize;
  const to = from + pageSize - 1;
  const trimmed = params.search.trim();

  let countQuery = supabase
    .from('novels')
    .select('id', { count: 'exact', head: true })
    .eq('is_hidden', false)
    .eq('is_ryuseigai', params.isRyuseigai);
  if (trimmed) {
    countQuery = countQuery.or(`title.ilike.%${trimmed}%,author.ilike.%${trimmed}%`);
  }

  let novelsQuery = supabase
    .from('novels')
    .select(LIST_NOVEL_COLUMNS)
    .eq('is_hidden', false)
    .eq('is_ryuseigai', params.isRyuseigai)
    .order('date', { ascending: false })
    .range(from, to);
  if (trimmed) {
    novelsQuery = novelsQuery.or(`title.ilike.%${trimmed}%,author.ilike.%${trimmed}%`);
  }

  const [countResult, novelsResult] = await Promise.all([countQuery, novelsQuery]);

  if (countResult.error) {
    return { ok: false, message: countResult.error.message };
  }
  if (novelsResult.error) {
    return { ok: false, message: novelsResult.error.message };
  }

  const novelsData = novelsResult.data ?? [];
  const novelIds = novelsData.map((n) => n.id);

    const voteByNovel = new Map<string, { commentCount: number; voteCount: number; sum: number }>();
    if (novelIds.length > 0) {
    const { data: commentsData, error: commentsError } = await supabase
      .from('comments')
      .select(LIST_COMMENT_COLUMNS)
      .in('novel_id', novelIds);

    if (commentsError) {
      return { ok: false, message: commentsError.message };
    }

    for (const c of commentsData ?? []) {
      const entry = voteByNovel.get(c.novel_id) ?? { commentCount: 0, voteCount: 0, sum: 0 };
      entry.commentCount += 1;
      if (typeof c.vote === 'number' && Number.isFinite(c.vote)) {
        entry.voteCount += 1;
        entry.sum += c.vote;
      }
      voteByNovel.set(c.novel_id, entry);
    }
  }

  const items: NovelSummary[] = novelsData.map((n) => {
    const agg = voteByNovel.get(n.id) ?? { commentCount: 0, voteCount: 0, sum: 0 };
    return {
      id: n.id,
      title: n.title,
      author: n.author,
      trip: n.trip ?? undefined,
      date: n.date,
      viewCount: n.view_count ? Number(n.view_count) : 0,
      commentCount: agg.commentCount,
      voteCount: agg.voteCount,
      voteSum: agg.sum,
      isRyuseigai: !!n.is_ryuseigai,
      isHidden: false,
    };
  });

  return {
    ok: true,
    items,
    totalCount: countResult.count ?? 0,
  };
}

export type NovelReadResult =
  | { ok: true; novel: Novel; comments: Comment[]; commentsFailed?: boolean }
  | { ok: false; message: string; unavailable?: boolean };

type NovelReadRow = {
  edition_no?: number | null;
  id: string;
  title: string;
  author: string;
  trip: string | null;
  body: string;
  date: string;
  view_count: number | string | null;
  is_hidden: boolean | null;
  is_ryuseigai: boolean | null;
  description: string | null;
  x_handle?: string | null;
  author_message: string | null;
  author_indent_mode: string | null;
};

type CommentReadRow = {
  edition_no?: number | null;
  id: string;
  novel_id: string;
  name: string | null;
  text: string;
  date: string;
  vote: number | null;
};

type InFlightRead = {
  id: string;
  revision: string;
  promise: Promise<NovelReadResult>;
  novel?: Novel;
  novelListeners: Array<(novel: Novel) => void>;
};

const inflightReads = new Map<string, InFlightRead>();

const mapReadNovel = (row: NovelReadRow): Novel => ({
  id: row.id,
  edition: row.edition_no ?? undefined,
  title: row.title,
  author: row.author,
  trip: row.trip ?? undefined,
  body: row.body,
  date: row.date,
  viewCount: row.view_count ? Number(row.view_count) : 0,
  commentCount: 0,
  voteCount: 0,
  voteSum: 0,
  isHidden: !!row.is_hidden,
  isRyuseigai: !!row.is_ryuseigai,
  description: row.description ?? undefined,
  ...profileFields(row.x_handle), authorMessage: row.author_message ?? undefined,
  authorIndentMode: normalizeAuthorIndentMode(row.author_indent_mode, 'raw'),
});

const mapReadComments = (rows: CommentReadRow[] | null): Comment[] =>
  (rows ?? []).map((row) => ({
    id: row.id,
    novelId: row.novel_id,
    edition: row.edition_no ?? undefined,
    name: row.name?.trim() || '名無し',
    text: row.text,
    date: row.date,
    vote: row.vote,
  }));

const notifyNovelListeners = (slot: InFlightRead, novel: Novel) => {
  if (slot.revision !== novelReadCacheRevision(slot.id)) return;
  slot.novel = novel;
  for (const listener of slot.novelListeners) listener(novel);
  slot.novelListeners.length = 0;
};

async function fetchNovelForReadFromSupabase(
  id: string,
  slot: InFlightRead | undefined,
  adminToken?: string,
): Promise<NovelReadResult> {
  const supabase = adminToken ? adminClient : publicReader;
  if (!supabase) {
    return { ok: false, message: 'Supabase が設定されていません。' };
  }

  const novelRequest = supabase
    .from('novels')
    .select(READ_NOVEL_COLUMNS)
    .eq('id', id)
    .eq('is_hidden', !!adminToken)
    .single();
  const commentsRequest = supabase
    .from('comments')
    .select(READ_COMMENT_COLUMNS)
    .eq('novel_id', id)
    .order('date', { ascending: true });
  if (adminToken) {
    novelRequest.setHeader('Authorization','Bearer '+adminToken);
    commentsRequest.setHeader('Authorization','Bearer '+adminToken);
  }

  // Supabase queries are lazy thenables; start both requests now.
  const commentsPromise = Promise.resolve(commentsRequest).catch(() => ({ data: null, error: { message: '感想の取得に失敗しました。' } }));

  const { data: novelData, error: novelError } = await novelRequest;
  if (novelError || !novelData) {
    const unavailable = novelError?.code === 'PGRST116' || !novelData && !novelError;
    if (unavailable && slot?.revision === novelReadCacheRevision(id)) evictNovelReadCache(id);
    return { ok: false, message: novelError?.message ?? '作品の取得に失敗しました。', unavailable };
  }

  if (novelData.id !== id || typeof novelData.is_hidden !== 'boolean') {
    return { ok:false, message:'作品の公開状態を確認できません。' };
  }
  if (novelData.is_hidden !== !!adminToken) {
    return {ok:false, unavailable:true, message:'作品の公開状態が変更されました。'};
  }
  const novel = mapReadNovel(novelData as NovelReadRow);
  if (slot) notifyNovelListeners(slot, novel);

  const { data: commentsData, error: commentsError } = await commentsPromise;
  if (commentsError || commentsData?.some(row => row.novel_id !== id)) {
    return { ok: true, novel, comments: [], commentsFailed: true };
  }

  const comments = mapReadComments(commentsData as CommentReadRow[] | null);
  return { ok: true, novel, comments };
}

// Private responses must never enter the shared public in-flight map.
export function loadHiddenNovel(id: string, adminToken: string) {
  return fetchNovelForReadFromSupabase(id, undefined, adminToken);
}

/** 同一 ID の進行中リクエストを共有し、本文到着時点で onNovel を呼ぶ */
export function loadNovelForRead(
  id: string,
  options?: { onNovel?: (novel: Novel) => void },
): Promise<NovelReadResult> {
  if (!publicReader) {
    return Promise.resolve({ ok: false, message: 'Supabase が設定されていません。' });
  }

  let slot = inflightReads.get(id);
  if (!slot || slot.revision !== novelReadCacheRevision(id)) {
    const created: InFlightRead = { id, revision: novelReadCacheRevision(id), promise: Promise.resolve({ ok: false, message: '' }), novelListeners: [] };
    created.promise = fetchNovelForReadFromSupabase(id, created).then((result): NovelReadResult => {
      if (result.ok && created.revision !== novelReadCacheRevision(id)) {
        return { ok: false, message: 'データが更新されました。再取得してください。' };
      }
      return result;
    }).finally(() => {
      if (inflightReads.get(id) === created) inflightReads.delete(id);
    });
    inflightReads.set(id, created);
    slot = created;
  }

  if (options?.onNovel) {
    if (slot.novel) options.onNovel(slot.novel);
    else slot.novelListeners.push(options.onNovel);
  }

  return slot.promise;
}
