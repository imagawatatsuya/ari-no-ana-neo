// Verify an application-scoped JSON export in an isolated, in-memory database.
// Input contains encrypted draft rows only. Never print row contents.
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';

const tables = ['drafts', 'revisions', 'operations', 'key_checks', 'correction_backups'];
if (!process.argv[2]) throw new Error('Usage: node scripts/verify-draft-backup.mjs <encrypted-export.json>');
async function verify() {
const backup = JSON.parse(await readFile(process.argv[2], 'utf8'));
for (const table of tables) assert.ok(Array.isArray(backup[table]), 'Missing ' + table);
const db = new PGlite();
try {
  await db.exec(`create schema draft_internal;
    create table draft_internal.drafts(id uuid primary key, owner_id uuid not null, revision integer not null,
      ciphertext text not null, label_ciphertext text not null, updated_at timestamptz not null,
      trashed_at timestamptz, published_id text, base_token text);
    create table draft_internal.revisions(draft_id uuid references draft_internal.drafts(id) on delete cascade,
      revision integer, ciphertext text not null, label_ciphertext text not null, saved_at timestamptz not null,
      primary key(draft_id,revision));
    create table draft_internal.operations(owner_id uuid, operation_id uuid, draft_id uuid not null,
      novel_id text not null, primary key(owner_id,operation_id));
    create table draft_internal.key_checks(owner_id uuid primary key, ciphertext text not null);
    create table draft_internal.correction_backups(owner_id uuid not null, operation_id uuid not null,
      novel_id text not null, ciphertext text not null, created_at timestamptz not null, primary key(owner_id,operation_id));
    alter table draft_internal.correction_backups enable row level security;
    alter table draft_internal.drafts enable row level security;
    alter table draft_internal.revisions enable row level security;
    alter table draft_internal.operations enable row level security;
    alter table draft_internal.key_checks enable row level security;`);
  for (const table of tables) {
    for (const row of backup[table]) {
      await db.query(`insert into draft_internal.${table} select * from jsonb_populate_record(null::draft_internal.${table}, $1::jsonb)`, [JSON.stringify(row)]);
    }
    const result = await db.query(`select count(*)::int as n from draft_internal.${table}`);
    assert.equal(result.rows[0].n, backup[table].length);
    for (const row of backup[table]) {
      const match = await db.query(`select exists(select 1 from draft_internal.${table} t
        where to_jsonb(t) = to_jsonb(jsonb_populate_record(null::draft_internal.${table}, $1::jsonb))) as ok`, [JSON.stringify(row)]);
      assert.equal(match.rows[0].ok, true, 'Restored row mismatch: ' + table);
    }
    console.log(table + ' restored: ' + result.rows[0].n);
  }
  const missing = await db.query(`select count(*)::int as n from draft_internal.drafts d
    left join draft_internal.key_checks k on k.owner_id=d.owner_id where k.owner_id is null`);
  assert.equal(missing.rows[0].n, 0, 'Missing owner key check');
  console.log('Encrypted draft rows and references verified. Decryption and production permissions require separate checks.');
} finally { await db.close(); }

}
verify().catch(() => { console.error('隔離復元に失敗しました。ファイル形式・権限・整合性を確認してください。'); process.exitCode = 1; });
