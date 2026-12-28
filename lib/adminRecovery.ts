import { sealDraft, unsealDraft, type DraftFields } from './adminDraftCrypto';
import { journal, type RecordVersion } from './draftJournal';

export type Current = { id: string; revision: number; publishedId: string | null };
export type RecoveryKind = 'editing' | 'history' | 'original' | 'conflict' | 'proposal';
export type Snapshot = { kind?: RecoveryKind; sourceId?: string; sourceRevision?: number; fields: DraftFields; current: Current | null; generation: number };
type Sealed = RecordVersion & { ciphertext: string };
const records = journal<Sealed>('ari-admin-recovery-v1');
const memory = new Map<string, Sealed>();
const fallback = 'ari-emergency-v1:';
function fallbackKey(row: Sealed) { return fallback + row.id + ':' + row.version; }
function clearFallback(row: Sealed) {
  const key = fallbackKey(row);
  if (localStorage.getItem(key) === JSON.stringify(row)) localStorage.removeItem(key);
}

const context = (owner: string, row: RecordVersion) =>
  JSON.stringify(['ari-recovery-v1', owner, row.id, row.version, row.updated]);

export async function recoveries(owner: string) {
  const prefix = owner + ':';
  const rows = new Map<string, Sealed>();
  let offline = false;
  try { for (const row of await records.list(prefix)) rows.set(row.id, row); }
  catch { offline = true; }
  try {
    for (const key of Object.keys(localStorage).filter(k=>k.startsWith(fallback+prefix))) {
      try {
        const row = JSON.parse(localStorage.getItem(key)!) as Sealed;
        if (fallbackKey(row)!==key || !row.id.startsWith(prefix) || typeof row.ciphertext!=='string') throw Error();
        rows.set(key,row);
      } catch { offline = true; }
    }
  } catch { offline = true; }
  for (const [id, row] of memory) if (id.startsWith(prefix)) { offline = true; rows.set(id, row); }
  return { rows: Array.from(rows.values()).sort((a,b)=>b.updated-a.updated), offline };
}

export async function readRecovery(owner: string, row: Sealed, secret: string) {
  if (!row.id.startsWith(owner + ':')) throw new Error('owner');
  return unsealDraft<Snapshot>(row.ciphertext, secret, context(owner, row));
}

export async function removeRecovery(row: Sealed) {
  if (typeof localStorage !== 'undefined' && localStorage.getItem(fallbackKey(row)) !== null) {
    clearFallback(row); return;
  }
  if (memory.get(row.id)?.version === row.version) { memory.delete(row.id); return; }
  await records.change(row.id, row.version);
}

// One independent slot per editing session, never shared with a duplicated tab.
// Serialize writes and cleanup. A superseded queued snapshot need not be sealed.
export function recoveryWriter<T = Snapshot>(owner: string, store = records) {
  const id = owner + ':' + crypto.randomUUID();
  let tail = Promise.resolve();
  let sequence = 0;
  let stored: string | null = null;
  let emergency: Sealed | undefined;
  let leaving = false;
  const stage = (row:Sealed) => {
    const key = fallbackKey(row);
    const value = JSON.stringify(row);
    localStorage.setItem(key,value);
    if (localStorage.getItem(key)!==value) throw Error('storage');
    const previous = emergency;
    emergency = row;
    if (previous && previous.version!==row.version) clearFallback(previous);
  };
  const fallbackAllowed = store === records;
  function enqueue<T>(work: () => Promise<T>) {
    const job = tail.then(work);
    tail = job.then(() => {}, () => {});
    return job;
  }
  return {
    flush: () => tail,
    leaving() {
      leaving = true;
      const row = memory.get(id);
      if (row && fallbackAllowed) try { stage(row); } catch { /* IndexedDB may still commit. */ }
    },
    save(snapshot: T, secret: string) {
      const ticket = ++sequence;
      return enqueue(async () => {
        if (ticket !== sequence) return false;
        const info = { id, version: crypto.randomUUID(), updated: Date.now() };
        const ciphertext = await sealDraft(snapshot, secret, context(owner, info));
        if (ticket !== sequence) return false;
        const row = { ...info, ciphertext };
        memory.set(id, row);
        if (leaving && fallbackAllowed) try { stage(row); } catch { /* Keep trying IndexedDB. */ }
        try {
          await store.change(id, stored, row);
          stored = row.version;
          if (emergency) {
            try { clearFallback(emergency); emergency = undefined; } catch { /* Preserve the encrypted duplicate. */ }
          }
        } catch (error) {
          // Only draft recoveries use this fallback. Correction journals have their own scope.
          if (!fallbackAllowed || typeof localStorage === 'undefined') throw error;
          stage(row);
        }
        memory.delete(id);
        return ticket === sequence;
      });
    },
    clear() {
      sequence++;
      return enqueue(async () => {
        if (stored) await store.change(id, stored);
        if (emergency) clearFallback(emergency);
        stored = null;
        memory.delete(id);
      });
    },
  };
}
