import { sealDraft, unsealDraft, type DraftFields } from './adminDraftCrypto';
import { journal, type RecordVersion } from './draftJournal';

export type Current = { id: string; revision: number; publishedId: string | null; copyLabel?: string };
export type RecoveryKind = 'editing' | 'history' | 'original' | 'conflict' | 'proposal';
export type Snapshot = { createId?: string; kind?: RecoveryKind; sourceId?: string; sourceRevision?: number; fields: DraftFields; current: Current | null; generation: number };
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

function same(a:Sealed,b:Sealed) {
  return a.id===b.id && a.version===b.version && a.updated===b.updated && a.ciphertext===b.ciphertext;
}

async function scan(owner:string) {
  const prefix=owner+':';
  const rows:Sealed[]=[];
  const groups=new Map<string,Sealed[]>();
  let offline=false;
  function add(row:Sealed) {
    if (typeof row?.id!=='string' || !row.id.startsWith(prefix) || typeof row.version!=='string' ||
        !row.version || !Number.isSafeInteger(row.updated) || typeof row.ciphertext!=='string') {
      offline=true; return;
    }
    const key=JSON.stringify([row.id,row.version]);
    const group=groups.get(key)??[];
    if (group.some(other=>same(row,other))) return;
    group.push(row); groups.set(key,group); rows.push(row);
  }
  let db:Sealed[]=[];
  try { db=await records.list(prefix); db.forEach(add); }
  catch { offline=true; }
  try {
    for (const key of Object.keys(localStorage).filter(k=>k.startsWith(fallback+prefix))) {
      try {
        const row=JSON.parse(localStorage.getItem(key)!);
        if (fallbackKey(row)===key) add(row);
        else offline=true;
      } catch { offline=true; }
    }
  } catch { offline=true; }
  for (const [id,row] of memory) if(id.startsWith(prefix)) add(row);
  const conflicts=new Set([...groups.values()].filter(group=>group.length>1).flat());
  return {rows:rows.sort((a,b)=>b.updated-a.updated),offline,db,conflicts};
}

export async function recoveries(owner:string) {
  const {rows,offline,conflicts}=await scan(owner);
  return {rows,offline:offline || rows.some(row=>memory.get(row.id)===row),conflicts};
}

export async function readRecovery(owner: string, row: Sealed, secret: string) {
  if (!row.id.startsWith(owner + ':')) throw new Error('owner');
  return unsealDraft<Snapshot>(row.ciphertext, secret, context(owner, row));
}

export async function removeRecovery(row: Sealed) {
  const owner=row.id.split(':')[0];
  const before=await scan(owner);
  const match=(other:Sealed)=>same(row,other);
  if (!owner || before.offline || !before.rows.some(match) || [...before.conflicts].some(match))
    throw Error('退避の一致を確認できません。');
  if (before.db.some(match)) await records.change(row.id,row.version,undefined,match);
  const key=fallbackKey(row);
  const value=localStorage.getItem(key);
  if (value!==null && match(JSON.parse(value))) localStorage.removeItem(key);
  const current=memory.get(row.id);
  if (current && match(current)) memory.delete(row.id);
  const after=await scan(owner);
  if (after.offline || after.rows.some(r=>r.id===row.id && r.version===row.version))
    throw Error('退避の破棄を確認できません。');
}

// One independent slot per editing session, never shared with a duplicated tab.
// Serialize writes and cleanup. A superseded queued snapshot need not be sealed.
export function recoveryWriter<T = Snapshot>(owner: string, store = records, beforeRecovery = false) {
  const id = owner + (beforeRecovery ? ':before:' : ':') + crypto.randomUUID();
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
    id,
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
