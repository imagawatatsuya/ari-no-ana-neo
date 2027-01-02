import type { Current } from './adminRecovery';
import { sealDraft, unsealDraft, type DraftFields } from './adminDraftCrypto';
import { journal, type RecordVersion } from './draftJournal';

export type SentDraft = { revision: number; fingerprint: string; version: number | string };
export type PendingCreate = { id: string; source: Current | null; sent: SentDraft[]; base?: SentDraft };
type Copy = { attempt: PendingCreate; fields: DraftFields };
type Row = RecordVersion & { ciphertext: string };
const records = journal<Row>('ari-draft-copy-v1');
const context = (row: RecordVersion) => JSON.stringify(['ari-draft-copy-v1', row.id, row.version, row.updated]);
const changed = '複製記録を確認できません。別のタブでの操作や端末の保存設定を確認し、開き直してください。';

export const isCopyId = (id:string) => id[14] === '8';
// Before UUIDv8 slots, normal drafts and copies both used random UUIDs.
// An edit can change every field, so a different title only affects order.
export function legacyCandidates<T extends {id:string;title:string}>(rows:T[],source:string,title:string) {
  return rows.filter(row=>row.id!==source && !isCopyId(row.id))
    .sort((a,b)=>Number(b.title===title)-Number(a.title===title));
}

export function sameDraftFields(a:DraftFields,b:DraftFields) {
  return a.title===b.title && a.body===b.body && a.author===b.author &&
    a.description===b.description && a.authorMessage===b.authorMessage &&
    a.authorIndentMode===b.authorIndentMode && (a.xHandle??'')===(b.xHandle??'') &&
    (a.xUrl??'')===(b.xUrl??'');
}
export const sameCopy = (draft:Current, label:string) =>
  !isCopyId(draft.id) || (!!draft.copyLabel && draft.copyLabel===label);

// Stable UUIDv8 names for the server's 100-draft limit. This namespace is
// persistent: changing it would hide earlier copies from other devices.
// Include neither manuscript text nor revision, so edits do not create a new slot.
export async function copySlots(owner: string, source: string) {
  const encoder = new TextEncoder();
  return Promise.all(Array.from({length:100}, async (_, index) => {
    const name = JSON.stringify(['ari-copy-slot-v1', owner, source, index]);
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(name)), 0, 16);
    bytes[6] = (bytes[6] & 15) | 128;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = Array.from(bytes, n=>n.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  }));
}

// One outstanding operation per owner and source. The version read at unlock
// must still match at commit, including when two tabs both saw an empty slot.
export async function draftCopies(owner: string) {
  const prefix = owner + ':';
  const rows = new Map((await records.list(prefix)).map(row => [row.id, row]));
  return {
    has(source: string) { return rows.has(prefix + source); },
    async checkSource(source: string) {
      const id = prefix + source;
      // Another tab may have started a copy after this editor was unlocked.
      // Do not adopt its operation or silently save this tab's edits over the source.
      const live = (await records.list(id).catch(()=>{throw Error(changed);})).find(row => row.id === id);
      if (live?.version !== rows.get(id)?.version) throw Error(changed);
    },
    async read(source: string, secret: string) {
      const row = rows.get(prefix + source);
      if (!row) return;
      try {
        const copy = await unsealDraft<Copy>(row.ciphertext, secret, context(row));
        if (copy.attempt.source?.id !== source || !copy.attempt.id || copy.attempt.id === source ||
            !copy.attempt.sent.length || !copy.fields) throw Error();
        return copy;
      } catch { throw Error(changed); }
    },
    async write(source: string, copy: Copy, secret: string, valid: () => boolean) {
      const id = prefix + source;
      const previous = rows.get(id);
      const info = { id, version: crypto.randomUUID(), updated: Date.now() };
      try {
        const ciphertext = await sealDraft(copy, secret, context(info));
        if (!valid()) return;
        const row = { ...info, ciphertext };
        await records.change(id, previous?.version ?? null, row);
        rows.set(id, row);
      } catch { throw Error(changed); }
    },
    async clear(source: string) {
      const id = prefix + source;
      const row = rows.get(id);
      if (!row) return;
      try {
        await records.change(id, row.version, undefined, current => current.ciphertext === row.ciphertext);
        rows.delete(id);
      } catch { throw Error(changed); }
    },
  };
}
