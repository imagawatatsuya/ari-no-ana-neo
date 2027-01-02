import { emptyDraft, type DraftFields, unsealDraft } from './adminDraftCrypto';
import { readRecovery, recoveries, recoveryWriter, type Current, type Snapshot } from './adminRecovery';
import { isAuthorIndentMode } from '../types';
import { sameCopy } from './draftCopies';

type Candidates = Awaited<ReturnType<typeof recoveries>>;
type Row = Candidates['rows'][number];
export type Review = { row: Row; local: Snapshot; server: DraftFields };
export type Resume = { row: Row; local: Snapshot; prior?: DraftFields; identical: boolean; release: () => void };

// Never take an active editor's checkpoint, including a duplicated browser tab.
function claim(id: string): Promise<(() => void) | undefined> {
  return new Promise(resolve => {
    if (!navigator.locks) return resolve(undefined);
    void navigator.locks.request('ari-draft:' + id, { ifAvailable: true }, lock => {
      if (!lock) return resolve(undefined);
      return new Promise<void>(release => resolve(release));
    }).catch(() => resolve(undefined));
  });
}

export function draftWriter(owner: string) {
  const slot = recoveryWriter(owner);
  let lease: ReturnType<typeof claim> | undefined;
  const release = () => { void lease?.then(done => done?.()); };
  return {
    createId: crypto.randomUUID(),
    flush: slot.flush,
    save(snapshot: Snapshot, key: string) {
      lease ??= claim(slot.id);
      return slot.save(snapshot, key);
    },
    leaving() {
      slot.leaving();
      queueMicrotask(() => void slot.flush().then(release));
    },
    clear() { return slot.clear().finally(release); },
  };
}

export const isPrior = (row: Row) => row.id.includes(':before:');

function validFields(fields: DraftFields) {
  const required = emptyDraft();
  return fields && isAuthorIndentMode(fields.authorIndentMode) &&
    Object.keys(required).every(k => typeof fields[k as keyof DraftFields] === 'string') &&
    Object.entries(fields).every(([k,v]) => typeof v === 'string' &&
      (Object.prototype.hasOwnProperty.call(required,k) || k === 'xHandle' || k === 'xUrl'));
}

function soleCandidate(scan: Candidates) {
  const rows = scan.rows.filter(row => !isPrior(row));
  return !scan.offline && !scan.conflicts.size && rows.length === 1 ? rows[0] : undefined;
}

export async function planResume(owner: string, scan: Candidates, key: string, requested: string | undefined,
  exists: (id: string) => boolean, get: (id: string) => Promise<Current & {body: string; label: string; trashedAt?: string | null}>, valid: () => boolean
): Promise<Resume | Review | undefined> {
  const row = soleCandidate(scan);
  if (!row) return;
  const release = await claim(row.id);
  if (!release) return;
  let claimed = false;
  try {
    const local = await readRecovery(owner, row, key);
    // A create may have committed even though the response never reached this tab.
    if (local.current === null) {
      // Legacy checkpoints cannot prove that a previous create did not succeed.
      if (!local.createId) return;
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(local.createId)) return;
      if (exists(local.createId)) local.current = {id:local.createId, revision:0, publishedId:null};
    }
    const { current, fields } = local;
    if (!valid() || local.kind !== 'editing' || !validFields(fields) ||
        (requested && requested !== 'new' && requested !== current?.id)) return;
    let prior: DraftFields | undefined;
    if (current !== null) {
      if (!current?.id || current.publishedId || !Number.isSafeInteger(current.revision)) return;
      const server = await get(current.id);
      if (!valid() || server.id !== current.id || server.trashedAt || server.publishedId) return;
      prior = await unsealDraft<DraftFields>(server.body, key, JSON.stringify(['ari-draft-v1',owner,current.id,'body']));
      if (!validFields(prior)) return;
      if (!sameCopy(current,server.label)) return {row,local,server:prior};
      const identical = Object.keys({...fields,...prior}).every(k =>
        (fields[k as keyof DraftFields] ?? '') === (prior![k as keyof DraftFields] ?? ''));
      if (identical) {
        if (server.revision < current.revision || !Number.isSafeInteger(server.revision)) return;
        local.current = {...current, revision:server.revision};
        prior = undefined;
      } else if (current.revision < 1 || server.revision !== current.revision) {
        // No write authority for this version. Present the difference as copy-only.
        return {row, local, server:prior};
      }
    }
    const latest = soleCandidate(await recoveries(owner));
    if (!valid() || latest?.id !== row.id || latest.version !== row.version || latest.ciphertext !== row.ciphertext) return;
    if (prior && current) {
      const pin = recoveryWriter(owner, undefined, true);
      if (!await pin.save({kind:'original',sourceId:current.id,sourceRevision:current.revision,
        fields:prior,current:null,generation:local.generation},key)) return;
    }
    if (!valid()) return;
    claimed = true;
    return {row,local,prior,identical:!!current && !prior,release};
  } finally {
    if (!claimed) release();
  }
}
