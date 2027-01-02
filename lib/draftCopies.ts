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
      const live = (await records.list(id)).find(row => row.id === id);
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
