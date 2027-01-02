// Offline rehearsal. No connection string, credentials, exported SQL or row data in logs.
import { PGlite } from '@electric-sql/pglite';
import { readFile, realpath } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { relative, isAbsolute, sep } from 'node:path';
import assert from 'node:assert/strict';

export const migrations = [
  '20261022_public_access_hardening','20261022_security_attestation','20261121055457_ryuseigai_read_only',
  '20261222000000_admin_drafts','20261223000000_safe_admin_mutations','20261225000000_safe_corrections',
  '20261226000000_publication_lint','20261227000000_require_correction_backup',
  '20261228000000_canonical_notes','20261229000000_compatible_edits','20261230000000_editorial_guardrails','20261231000000_publishing_safety',
  '20270101000000_receipt_integrity','20270102000000_managed_manuscripts','20270103000000_public_editions','20270104000000_author_profiles','20270105000000_copy_guard',
];
const appTables = ['admin_users','novels','comments'];
const privateTables = ['key_checks','drafts','revisions','operations','correction_backups'];
const file = path => readFile(new URL('../'+path,import.meta.url),'utf8');

// Pin both ends independently of the snapshot. Only explicitly rehearsed transitions are valid.
const versions = { v14: 10, v15: 11, v16: 12, v17: 13, v18: 14, v19: 15, v20: 16, v21: 17 };
export function verifyHistory(data, mode = 'archive', previous) {
  const version = Object.keys(versions).find(k => versions[k] === data.history.length);
  if (['v19','v20','v21'].includes(version)!==Array.isArray(data.editions) || !version || (version !== 'v14') !== Array.isArray(data.article_events)) throw Error();
  const exact = (snapshot, n) => {
    const expected = migrations.slice(0,n).sort();
    if (expected.length !== n || JSON.stringify([...snapshot.history].sort()) !== JSON.stringify(expected)) throw Error();
  };
  exact(data, versions[version]);
  if (mode === 'latest') exact(data, migrations.length);
  else if (mode !== 'archive') {
    if (!previous || !['v14-v15','v15-v16','v16-v17','v17-v18','v18-v19','v19-v20','v20-v21'].includes(mode) ||
        mode !== verifyHistory(previous) + '-' + version) throw Error();
  }
  return version;
}

export async function rehearse(app, encrypted) {
  if (app.auth_ids !== undefined) assert.deepEqual([...app.auth_ids].sort(),app.admin_users.map(r=>r.user_id).sort());
  const legacyEvents = !app.history?.includes(migrations[12]);
  const modern = Object.hasOwn(encrypted,'article_events');
  if (app.history !== undefined) verifyHistory({ ...encrypted, history: app.history });
  const db = new PGlite();
  const truth = async query => assert.equal((await db.query(query)).rows[0].ok,true);
  async function restore(table, rows, insert) {
    assert.ok(Array.isArray(rows));
    const keys = (await db.query('select attname from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped',[table])).rows.map(r=>r.attname).sort();
    if (insert) for (const row of rows) {
      assert.deepEqual(Object.keys(row).sort(),keys);
      await db.query('insert into '+table+' select * from jsonb_populate_record(null::'+table+', $1::jsonb)',[JSON.stringify(row)]);
    }
    // Compare multisets in PostgreSQL so missing, duplicated and substituted rows fail.
    const result = await db.query('with expected as (select * from jsonb_populate_recordset(null::'+table+',$1::jsonb)) '+
        'select not exists((table expected except all table '+table+') union all (table '+table+' except all table expected)) as ok',[JSON.stringify(rows)]);
    assert.equal(result.rows[0].ok,true);
  }
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key); create table auth.sessions(id uuid primary key,user_id uuid);
      create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select '{}'::jsonb$$;
      grant usage on schema auth,public to anon,authenticated;
      grant execute on all functions in schema auth to anon,authenticated;`);
    await db.exec(await file('tests/fixtures/legacy-production-schema.sql'));
    for (const row of app.admin_users) await db.query('insert into auth.users values($1)',[row.user_id]);
    const originalRows=Object.fromEntries(appTables.map(t=>[t,app[t].map(({edition_no,x_handle,...row})=>row)]));
    for (const table of appTables) await restore('public.'+table,modern && table==='novels'
      ? originalRows.novels.map(({revision,trashed_at,...original})=>original) : originalRows[table],true);
    await db.exec("create schema vault;create table vault.decrypted_secrets(id uuid,decrypted_secret text);");
    for (const migration of migrations.slice(0,14)) await db.exec(await file('supabase/migrations/'+migration+'.sql'));
    if (modern) {
      await db.exec('alter table public.novels disable trigger user');
      await db.query('update public.novels n set revision=x.revision,trashed_at=x.trashed_at from jsonb_populate_recordset(null::public.novels,$1::jsonb) x where x.id=n.id and (n.revision,n.trashed_at) is distinct from (x.revision,x.trashed_at)',[JSON.stringify(app.novels)]);
      await db.exec('alter table public.novels enable trigger user');
    }
    for (const table of appTables) await restore('public.'+table,!modern && table==='novels'
      ? originalRows.novels.map(row=>({...row,revision:1,trashed_at:null})) : originalRows[table],false);
    for (const table of [...privateTables,'article_events']) {
      await restore('draft_internal.'+table,table==='article_events' && legacyEvents
        ? (encrypted.article_events ?? []).map(row=>({after_revision:null,after_hidden:null,after_archive:null,after_trash:null,batch_size:null,...row}))
        : encrypted[table],true);
      await truth("select not has_table_privilege('anon','draft_internal."+table+"','select') and not has_table_privilege('authenticated','draft_internal."+table+"','select') as ok");
    }
    for(const table of ['keyring','legacy_copies']) {
      if(app.history?.includes(migrations[13])) await restore('draft_internal.'+table,encrypted[table],true);
    }
    await db.exec(await file('supabase/migrations/'+migrations[14]+'.sql'));
    const profiles=app.history?.includes(migrations[15]);
    if(profiles) {
      await db.exec(await file('supabase/migrations/'+migrations[15]+'.sql'));
      assert.ok(app.novels.every(n=>Object.hasOwn(n,'x_handle')));
    }
    if(app.history?.includes(migrations[14])){
      await db.exec('truncate private.editions');
      await restore('private.editions',encrypted.editions,true);
      for(const table of ['novels','comments']){
        await db.exec('alter table public.'+table+' disable trigger user');
        if(profiles && table==='novels') await db.query('update public.novels t set x_handle=r.x_handle from jsonb_populate_recordset(null::public.novels,$1::jsonb) r where t.id=r.id',[JSON.stringify(app.novels)]);
        await db.query('update public.'+table+' t set edition_no=r.edition_no from jsonb_populate_recordset(null::public.'+table+',$1::jsonb) r where t.id=r.id and t.edition_no is distinct from r.edition_no',[JSON.stringify(app[table])]);
        await db.exec('alter table public.'+table+' enable trigger user');
        await restore('public.'+table,app[table],false);
      }
    }
    if(!profiles) await db.exec(await file('supabase/migrations/'+migrations[15]+'.sql'));
    await db.exec(await file('supabase/migrations/'+migrations[16]+'.sql'));
    await verifyRelationships(db);
    await truth('select not exists(select from draft_internal.article_events group by owner_id,operation_id having count(distinct action)>1 or count(distinct created_at)>1 or (count(batch_size)>0 and (count(*)<>count(batch_size) or min(batch_size)<>count(*) or max(batch_size)<>count(*)))) as ok');
    await truth('select not exists(select owner_id from draft_internal.article_events except select user_id from public.admin_users) as ok');
    await truth('select public.security_health() and public.editorial_schema_ready_v21() as ok');
    await db.exec('set role anon');
    await truth('select not exists(select 1 from public.novels where is_hidden) as ok');
    await truth('select not exists(select 1 from public.comments c where not exists(select 1 from public.novels n where n.id=c.novel_id)) as ok');
  } finally { await db.close(); }
}

export async function verifyRelationships(db) {
    const truth = async query => assert.equal((await db.query(query)).rows[0].ok,true);
    await truth(`select not exists(
      select 1 from draft_internal.drafts d left join draft_internal.key_checks k using(owner_id)
      where k.owner_id is null or d.revision < 1 or d.ciphertext='' or d.label_ciphertext=''
      union all select 1 from draft_internal.revisions r join draft_internal.drafts d on d.id=r.draft_id
        where r.revision > d.revision or r.revision < 1 or r.ciphertext='' or r.label_ciphertext=''
      union all select 1 from draft_internal.operations o join draft_internal.drafts d on d.id=o.draft_id
        where d.owner_id<>o.owner_id or d.published_id is distinct from o.novel_id
      union all select 1 from draft_internal.correction_backups where ciphertext=''
      union all select 1 from draft_internal.key_checks where ciphertext=''
    ) as ok`);
    // Deleted drafts and articles may legitimately leave historical operation records.
    await truth(`select not exists(select owner_id from (
      select owner_id from draft_internal.key_checks union select owner_id from draft_internal.operations
      union select owner_id from draft_internal.correction_backups) x
      except select user_id from public.admin_users) as ok`);
}

async function load(path) {
  const source = await realpath(path);
  const rel = relative(await realpath(fileURLToPath(new URL('../',import.meta.url))),source);
  if (!isAbsolute(rel) && !rel.startsWith('..'+sep)) throw Error();
  return JSON.parse(await readFile(source,'utf8'));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  Promise.all(process.argv.slice(2,4).map(load)).then(([a,b])=>rehearse(a,b))
    .then(()=>console.log('隔離DBの行・所有者・権限を確認しました。実際のAuthと復号は別途確認してください。'))
    .catch(()=>{ console.error('隔離復元に失敗しました。形式・世代・所有者・権限を確認してください。'); process.exitCode=1; });
}
