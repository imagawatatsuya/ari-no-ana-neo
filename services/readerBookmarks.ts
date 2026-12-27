import { scopedStorageKey } from '../lib/storageKey';

export const READER_BOOKMARKS_STORAGE_KEY = scopedStorageKey('bunsho_reader_bookmarks_v1');

export interface ReaderBookmark {
  novelId: string;
  fragmentIndex: number;
  savedAt: string;
  version?: number;
  excerpt?: string;
  digest?: string;
}

export type ReaderBookmarks = Record<string, ReaderBookmark>;

const normalizeNovelId = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  return normalized || null;
};

const normalizeFragmentIndex = (value: unknown): number | null => {
  const normalized = typeof value === 'number' ? value : Number(value);
  if (!Number.isSafeInteger(normalized) || normalized < 1) return null;
  return normalized;
};

const normalizeBookmarkRecord = (
  value: unknown,
  novelId: string,
): ReaderBookmark | null => {
  if (!value || typeof value !== 'object') return null;

  const record = value as Partial<ReaderBookmark>;
  const recordNovelId = normalizeNovelId(record.novelId);
  const fragmentIndex = normalizeFragmentIndex(record.fragmentIndex);
  if (recordNovelId !== novelId || fragmentIndex === null) return null;

  if (record.version === 3) {
    if (typeof record.digest !== 'string' || !/^[a-f0-9]{64}$/.test(record.digest)) return null;
    return {novelId,fragmentIndex,version:3,digest:record.digest,savedAt:record.savedAt ?? ''};
  }
  if (record.version !== undefined && record.version !== 1 && record.version !== 2) return null;
  if (record.version === 2 && !record.excerpt) return null;
  return {
    novelId,
    fragmentIndex,
    savedAt: typeof record.savedAt === 'string' ? record.savedAt : '',
    ...(record.version === 2 && typeof record.excerpt === 'string'
      ? { version: 2, excerpt: record.excerpt.slice(0, 80) } : {}),
  };
};

export const parseReaderBookmarks = (raw: string | null): ReaderBookmarks => {
  if (!raw) return {};

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    const bookmarks: ReaderBookmarks = {};
    for (const [key, value] of Object.entries(parsed)) {
      const novelId = normalizeNovelId(key);
      if (!novelId) continue;

      const bookmark = normalizeBookmarkRecord(value, novelId);
      if (bookmark) {
        bookmarks[novelId] = bookmark;
      }
    }
    return bookmarks;
  } catch {
    return {};
  }
};

export const updateReaderBookmarks = (
  bookmarks: ReaderBookmarks,
  novelId: string,
  fragmentIndex: number | null,
  savedAt = new Date().toISOString(),
): ReaderBookmarks => {
  const normalizedNovelId = normalizeNovelId(novelId);
  if (!normalizedNovelId) return bookmarks;

  const next = { ...bookmarks };
  if (fragmentIndex === null) {
    delete next[normalizedNovelId];
    return next;
  }

  const normalizedFragmentIndex = normalizeFragmentIndex(fragmentIndex);
  if (normalizedFragmentIndex === null) return bookmarks;

  next[normalizedNovelId] = {
    novelId: normalizedNovelId,
    fragmentIndex: normalizedFragmentIndex,
    savedAt,
  };
  return next;
};

export const loadReaderBookmark = (novelId: string): ReaderBookmark | null => {
  const normalizedNovelId = normalizeNovelId(novelId);
  if (!normalizedNovelId || typeof window === 'undefined') return null;

  try {
    const bookmarks = parseReaderBookmarks(
      window.localStorage.getItem(READER_BOOKMARKS_STORAGE_KEY),
    );
    return bookmarks[normalizedNovelId] ?? null;
  } catch {
    return null;
  }
};

export const saveReaderBookmark = (
  novelId: string,
  fragmentIndex: number | null,
  digest?: string,
): boolean => {
  const normalizedNovelId = normalizeNovelId(novelId);
  if (!normalizedNovelId || typeof window === 'undefined') return false;

  try {
    const current = parseReaderBookmarks(
      window.localStorage.getItem(READER_BOOKMARKS_STORAGE_KEY),
    );
    const next = updateReaderBookmarks(current, normalizedNovelId, fragmentIndex);
    if (fragmentIndex !== null && digest && next[normalizedNovelId]) {
      next[normalizedNovelId] = { ...next[normalizedNovelId], version: 3, digest };
    }
    window.localStorage.setItem(READER_BOOKMARKS_STORAGE_KEY, JSON.stringify(next));
    return true;
  } catch {
    return false;
    // Private browsing or storage restrictions should not block reading.
  }
};

export async function bookmarkDigest(text:string) {
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
