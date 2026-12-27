import { classifyDrafts } from './draftValidation';
import { journal, StaleVersion, StorageTimeout, type RecordVersion } from './draftJournal';
import { AuthorIndentMode, normalizeAuthorIndentMode } from '../types';
import { scopedStorageKey } from './storageKey';

const DRAFT_KEY = scopedStorageKey('ari_post_draft_v1');

export type PostDraft = {
  title: string;
  description: string;
  authorMessage: string;
  name: string;
  body: string;
  authorIndentMode: AuthorIndentMode;
};

export function readPostDraft(source?: string): PostDraft | null {
  try {
    const raw = source ?? localStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PostDraft;
    if (typeof parsed.title !== 'string' || typeof parsed.body !== 'string') return null;
    return {
      title: parsed.title,
      description: typeof parsed.description === 'string' ? parsed.description : '',
      authorMessage: typeof parsed.authorMessage === 'string' ? parsed.authorMessage : '',
      name: typeof parsed.name === 'string' ? parsed.name : '',
      body: parsed.body,
      // A draft is a new author's choice, so its missing value follows the
      // site's no-automatic-indentation convention rather than legacy posts.
      authorIndentMode: normalizeAuthorIndentMode(parsed.authorIndentMode, 'none'),
    };
  } catch {
    return null;
  }
}

export type LocalDraft = RecordVersion & { fields: PostDraft; sending?: string };
const records = journal<LocalDraft>('ari-post-drafts-v2');
export const preference = scopedStorageKey('ari-no-post-storage');
export function privateMode() {
  try { return localStorage.getItem(preference) === '1'; } catch { return true; }
}
export function rememberPrivate(value: boolean) {
  if (value) localStorage.setItem(preference, '1'); else localStorage.removeItem(preference);
}

async function migrateLegacy() {
  const raw = localStorage.getItem(DRAFT_KEY);
  if (raw !== null) {
    const fields = readPostDraft(raw);
    if (!fields) throw new Error('legacy');
    const parsed = JSON.parse(raw);
    if (Object.keys(parsed).some(key => !Object.prototype.hasOwnProperty.call(fields, key))) throw new Error('legacy');
    for (const key of ['authorMessage','description','name']) {
      if (parsed[key] !== undefined && typeof parsed[key] !== 'string') throw new Error('legacy');
    }
    if (parsed.authorIndentMode !== undefined && parsed.authorIndentMode !== fields.authorIndentMode)
      throw new Error('legacy');
    // Deterministic import key also makes two tabs migrating concurrently safe.
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw));
    const id = 'legacy-' + Array.from(new Uint8Array(bytes), x => x.toString(16).padStart(2,'0')).join('');
    try {
      await records.change(id, null, { id, fields, version: crypto.randomUUID(), updated: Date.now() });
    } catch (e) { if (!(e instanceof StaleVersion)) throw e; }
    const restored = classifyDrafts(await records.list()).items.find(row => row.id === id);
    if (JSON.stringify(restored?.fields) !== JSON.stringify(fields)) throw new Error('legacy');
    if (localStorage.getItem(DRAFT_KEY) === raw) localStorage.removeItem(DRAFT_KEY);
  }
}

export async function loadLocalDrafts() {
  let legacyFailed = false;
  try { await migrateLegacy(); } catch { legacyFailed = true; }
  return { ...classifyDrafts(await records.list()), legacyFailed };
}

export function postWriter(recovery = false) {
  let current: LocalDraft | undefined;
  let queue = Promise.resolve();
  let serial = 0;
  let uncertain: LocalDraft | undefined;
  async function reconcile() {
    if (!uncertain) return;
    const pending = uncertain;
    const rows = await records.list();
    const found = rows.find(row=>row.id===pending.id);
    if (found?.version === pending.version) {
      if (JSON.stringify(found.fields) !== JSON.stringify(pending.fields)) throw new StaleVersion();
      current = pending;
    } else if (found ? found.version !== current?.version || !current : !!current) throw new StaleVersion();
    uncertain = undefined;
  }
  function schedule(fn: () => Promise<void>) {
    const result = queue.then(fn);
    queue = result.catch(() => {});
    return result;
  }
  return {
    current: () => current,
    flush: () => queue,
    uncertain: () => !!uncertain,
    select(row?: LocalDraft) { current = row; uncertain = undefined; },
    rejectSending(row:LocalDraft) {
      return schedule(async()=>{
        if (privateMode() || current!==row || !row.sending) throw new StaleVersion();
        const next = {id:row.id,fields:row.fields,version:crypto.randomUUID(),updated:Date.now()};
        await records.change(row.id,row.version,next);
        current = next;
      });
    },
    markSending() {
      return schedule(async () => {
        if (!current || privateMode() || uncertain) throw new StaleVersion();
        if (current.sending) return;
        const next = {...current, version: crypto.randomUUID(), sending: current.version, updated: Date.now()};
        try { await records.change(next.id,current.version,next); }
        catch (e) { if (e instanceof StorageTimeout) uncertain = next; throw e; }
        current = next;
      });
    },
    save(fields: PostDraft) {
      const token = ++serial;
      return schedule(async () => {
        if (token !== serial) return;
        if (privateMode()) throw new Error('storage disabled');
        await reconcile();
        if (token !== serial) return;
        if (privateMode()) throw new Error('storage disabled');
        if (current && JSON.stringify(current.fields) === JSON.stringify(fields)) return;
        const base = current?.sending ? undefined : current;
        const row = { id: base?.id ?? (recovery || current?.sending ? crypto.randomUUID() : 'single'), version: crypto.randomUUID(), updated: Date.now(), fields };
        try { await records.change(row.id, base?.version ?? null, row); }
        catch (error) {
          if (error instanceof StaleVersion && current) {
            const latest = classifyDrafts(await records.list()).items.find(r=>r.id===current?.id);
            if (latest?.sending === current.version) {
              const fork = {...row,id:crypto.randomUUID()};
              await records.change(fork.id,null,fork);
              current = fork;
              return;
            }
          }
          if (error instanceof StorageTimeout) uncertain = row;
          throw error;
        }
        current = row;
      });
    },
    clear() {
      return schedule(async () => {
        if (current) await records.change(current.id, current.version);
        current = undefined;
      });
    },
  };
}

export function downloadDraft(draft: PostDraft) {
  const { body, ...metadata } = draft;
  const url = URL.createObjectURL(new Blob([JSON.stringify(metadata, null, 2), '\n\n', body], { type: 'text/plain;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url; link.download = 'ari-manuscript.txt'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
