import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('encrypted draft backup restores rows and rejects missing owner keys', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ari-backup-test-'));
  const file = join(dir, 'fixture.json');
  const id = '00000000-0000-0000-0000-000000000001';
  const fixture = {
    drafts: [{ id, owner_id: id, revision: 1, ciphertext: 'cipher', label_ciphertext: 'label',
      updated_at: '2026-01-01T00:00:00Z', trashed_at: null, published_id: null, base_token: null }],
    revisions: [{ draft_id: id, revision: 1, ciphertext: 'cipher', label_ciphertext: 'label', saved_at: '2026-01-01T00:00:00Z' }],
    correction_backups: [{ owner_id: id, operation_id: id, novel_id: 'test', ciphertext: 'private-fixture', created_at: '2026-01-01T00:00:00Z' }],
    operations: [], key_checks: [{ owner_id: id, ciphertext: 'check' }],
  };
  const run = () => promisify(execFile)(process.execPath, ['scripts/verify-draft-backup.mjs', file]);
  try {
    await writeFile(file, JSON.stringify(fixture));
    assert.match((await run()).stdout, /Encrypted draft rows/);
    await writeFile(file, JSON.stringify({ ...fixture, key_checks: [] }));
    await assert.rejects(run(), error => !error.stderr.includes('private-fixture'));
    await writeFile(file, JSON.stringify({ ...fixture, correction_backups: undefined }));
    await assert.rejects(run());
    await writeFile(file, 'private-fixture');
    await assert.rejects(run(), error => !error.stderr.includes('private-fixture'));
  } finally { await rm(dir, { recursive: true, force: true }); }
});
