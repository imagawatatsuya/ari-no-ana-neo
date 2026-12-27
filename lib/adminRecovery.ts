import { sealDraft, unsealDraft, type DraftFields } from './adminDraftCrypto';
import { journal, type RecordVersion } from './draftJournal';

export type Current = { id: string; revision: number; publishedId: string | null };
export type Snapshot = { fields: DraftFields; current: Current | null; generation: number };
type Sealed = RecordVersion & { ciphertext: string };
const records = journal<Sealed>('ari-admin-recovery-v1');
const memory = new Map<string, Sealed>();
const context = (owner: string, row: RecordVersion) =>
  JSON.stringify(['ari-recovery-v1', owner, row.id, row.version, row.updated]);

export async function recoveries(owner: string) {
  const prefix = owner + ':';
  const rows = new Map<string, Sealed>();
  let offline = false;
  try { for (const row of await records.list(prefix)) rows.set(row.id, row); }
  catch { offline = true; }
  for (const [id, row] of memory) if (id.startsWith(prefix)) { offline = true; rows.set(id, row); }
  return { rows: Array.from(rows.values()), offline };
}

export async function readRecovery(owner: string, row: Sealed, secret: string) {
  if (!row.id.startsWith(owner + ':')) throw new Error('owner');
  return unsealDraft<Snapshot>(row.ciphertext, secret, context(owner, row));
}

export async function removeRecovery(row: Sealed) {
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
  function enqueue<T>(work: () => Promise<T>) {
    const job = tail.then(work);
    tail = job.then(() => {}, () => {});
    return job;
  }
  return {
    flush: () => tail,
    save(snapshot: T, secret: string) {
      const ticket = ++sequence;
      return enqueue(async () => {
        if (ticket !== sequence) return false;
        const info = { id, version: crypto.randomUUID(), updated: Date.now() };
        const ciphertext = await sealDraft(snapshot, secret, context(owner, info));
        if (ticket !== sequence) return false;
        const row = { ...info, ciphertext };
        memory.set(id, row);
        await store.change(id, stored, row);
        stored = row.version;
        memory.delete(id);
        return ticket === sequence;
      });
    },
    clear() {
      sequence++;
      return enqueue(async () => {
        if (stored) await store.change(id, stored);
        stored = null;
        memory.delete(id);
      });
    },
  };
}
