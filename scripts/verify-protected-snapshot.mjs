import { snapshotDiff, needsReview } from './snapshot-diff.mjs';
import { unpackSnapshot, compareGenerations } from './snapshot-format.mjs';
// Local, in-memory restore drill for operator-created PGP snapshots. Only aggregate output.
import { rehearse, verifyRelationships, verifyHistory } from './verify-recovery.mjs';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';

import { auditArticle } from '../lib/articleAudit.ts';
import { publicationErrors } from '../lib/manuscriptValidation.ts';

import { spawnSync } from 'node:child_process';
import * as pgp from 'openpgp';


async function readKey() {
  if (process.argv[4] === '--portable') {
    const chunks = [];
    if (process.stdin.isTTY) throw Error();
    for await (const chunk of process.stdin) chunks.push(chunk);
    const privateKey = await pgp.readPrivateKey({armoredKey:await readFile(process.argv[2],'utf8')});
    return pgp.decryptKey({privateKey,passphrase:Buffer.concat(chunks).toString().replace(/\r?\n$/,'')});
  }
  if (process.platform !== 'win32' || !process.argv[2] || !process.argv[3]) throw new Error();
  const key = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const unprotect = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command',
    '$v=[Console]::In.ReadToEnd(); $s=ConvertTo-SecureString $v; [System.Net.NetworkCredential]::new("",$s).Password'],
    { input: key.password, encoding: 'utf8', windowsHide: true });
  assert.equal(unprotect.status, 0, 'DPAPI decryption failed');
  return pgp.decryptKey({ privateKey: await pgp.readPrivateKey({ armoredKey: key.privateKey }), passphrase: unprotect.stdout.trim() });
}

async function readProtectedBackup(privateKey, path) {
  const message = await pgp.readMessage({ binaryMessage: new Uint8Array(await readFile(path)) });
  const { data } = await pgp.decrypt({ message, decryptionKeys: privateKey, format: 'utf8' });
  return unpackSnapshot(JSON.parse(data));
}

async function recoverKeys(backup,privateKey){
  const keys=new Map();
  for(const row of backup.keyring){
    const message=await pgp.readMessage({binaryMessage:new Uint8Array(Buffer.from(row.wrapped,'base64'))});
    const {owner,secret}=JSON.parse((await pgp.decrypt({message,decryptionKeys:privateKey})).data);
    if(owner!==row.owner_id || keys.has(owner) || !/^[a-f0-9]{64}$/.test(secret) ||
       row.digest!=='\\x'+createHash('sha256').update(secret).digest('hex'))throw Error();
    keys.set(owner,secret);
  }
  assert.deepEqual([...keys.keys()].sort(),[...backup.auth_ids].sort());
  return keys;
}

async function verifyManaged(backup,privateKey,strict){
  const keys=await recoverKeys(backup,privateKey);
  const {unsealDraft}=await import('../lib/adminDraftCrypto.ts');
  for(const d of backup.drafts){
    const key=keys.get(d.owner_id);
    for(const row of [d,...backup.revisions.filter(r=>r.draft_id===d.id)]){
      if(!row.ciphertext.startsWith('ari2:') && !strict)continue;
      if(!row.ciphertext.startsWith('ari2:')||!row.label_ciphertext.startsWith('ari2:'))throw Error();
      const context=kind=>JSON.stringify(['ari-draft-v1',d.owner_id,d.id,kind]);
      const body=await unsealDraft(row.ciphertext,key,context('body'));
      if(body.title!==await unsealDraft(row.label_ciphertext,key,context('label')))throw Error();
    }
  }
  for(const row of backup.correction_backups)if(row.ciphertext.startsWith('ari2:'))
    await unsealDraft(row.ciphertext,keys.get(row.owner_id),JSON.stringify(['ari-correction-v1',row.novel_id,row.operation_id]));
}

async function verify() {
  const key = await readKey();
  const current = await readProtectedBackup(key, process.argv[3]);
  const {data:backup, legacy} = current;
  const index = process.argv.indexOf('--previous');
  const previous = index < 0 ? null : await readProtectedBackup(key, process.argv[index+1]);
  const decreases = previous ? compareGenerations(current,previous) : [];
  const differences = previous ? snapshotDiff(previous.data,backup) : {};
  const args = process.argv.slice(4);
  let mode = 'archive';
  for (let i=0; i<args.length; i++) {
    const flag = args[i];
    if (args.indexOf(flag) !== i) throw Error();
    if (flag === '--portable' && i === 0) continue;
    if (flag === '--previous' && args[++i] && !args[i].startsWith('--')) continue;
    if (mode !== 'archive') throw Error();
    if (flag === '--latest') mode = 'latest';
    else if (flag === '--migration' && ['v14-v15','v15-v16','v16-v17','v17-v18','v18-v19','v19-v20','v20-v21'].includes(args[i+1])) mode = args[++i];
    else throw Error();
  }
  const strict = mode.startsWith('v');
  const version = verifyHistory(backup, mode, previous?.data);
  if(mode==='v18-v19'){
    const expected = backup.novels.filter(n=>!n.is_hidden && n.trashed_at===null);
    assert.equal(backup.editions.length,expected.length);
    assert.ok(backup.editions.every(e=>e.kind==='start' && e.num===1 && !e.restricted && e.note===null));
    assert.ok(backup.comments.every(c=>c.edition_no===null));
    assert.ok(backup.novels.every(n=>n.edition_no===(expected.includes(n)?1:null)));
    const strip=({edition_no,...row})=>row;
    Object.keys(differences).forEach(k=>delete differences[k]);
    Object.assign(differences,snapshotDiff(previous.data,{...backup,editions:[],novels:backup.novels.map(strip),comments:backup.comments.map(strip)}));
  }
  if(mode==='v19-v20'){
    assert.ok(backup.novels.every(n=>n.x_handle===null));
    Object.keys(differences).forEach(k=>delete differences[k]);
    Object.assign(differences,snapshotDiff(previous.data,{...backup,novels:backup.novels.map(({x_handle,...row})=>row)}));
  }
  if(['v18','v19','v20','v21'].includes(version)){
    await verifyManaged(backup,key,mode==='latest');
    if(mode==='v17-v18' && differences.keyring?.added===backup.admin_users.length &&
       !differences.keyring.changed && !differences.keyring.missing)delete differences.keyring;
  }
  if (previous) {
    verifyHistory(previous.data);
    if (strict) await rehearse(previous.data,previous.data);
  }
  if (!legacy) {

    await rehearse(backup,backup);
  }
  const db = new PGlite();
  let stage = 'schema';
  try {
    await db.exec(`create role anon; create role authenticated; create schema auth;
      create table auth.users(id uuid primary key); create table auth.sessions(id uuid primary key,user_id uuid);
      create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
      create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
      grant usage on schema auth,public to anon,authenticated; grant execute on all functions in schema auth to anon,authenticated;`);
    const file = p => readFile(new URL('../'+p,import.meta.url),'utf8');
    await db.exec((await file('supabase_schema_v2.sql')).replace('create extension if not exists pgcrypto;', ''));
    await db.exec('alter table public.novels drop constraint novels_title_length, drop constraint novels_body_length, drop constraint novels_author_length; alter table public.comments drop constraint comments_text_length, drop constraint comments_name_length;');
    stage = 'import';
    for (const user of backup.admin_users) await db.query('insert into auth.users(id) values ($1)', [user.user_id]);
    for (const table of ['novels','comments','admin_users']) {
      await db.exec(`alter table public.${table} disable trigger user`);
      for (const row of backup[table]) await db.query(`insert into public.${table} select * from jsonb_populate_record(null::public.${table},$1::jsonb)`,[JSON.stringify(row)]);
      await db.exec(`alter table public.${table} enable trigger user`);
    }
    stage = 'compare';
    for (const table of ['novels','comments','admin_users']) {
      const same = await db.query('select not exists (select to_jsonb(src) from jsonb_populate_recordset(null::public.'+table+',$1::jsonb) src except all select to_jsonb(t) from public.'+table+' t) as ok',[JSON.stringify(backup[table])]);
      assert.equal(same.rows[0].ok,true);
    }
    stage = 'baseline';
    for (const path of ['20261022_public_access_hardening','20261022_security_attestation','20261121055457_ryuseigai_read_only','20261222000000_admin_drafts','20261223000000_safe_admin_mutations'])
      await db.exec(await file('supabase/migrations/'+path+'.sql'));
    const fingerprint = async () => {
      const result = {};
      for (const table of ['novels','comments','admin_users']) {
        const rows = (await db.query(`select to_jsonb(t) as row from public.${table} t order by to_jsonb(t)::text`)).rows;
        result[table] = createHash('sha256').update(JSON.stringify(rows)).digest('hex');
        assert.equal(rows.length,backup[table].length);
      }
      return result;
    };
    stage = 'fingerprint';
    const before = await fingerprint();
    stage = 'migration';
    for (const path of ['20261225000000_safe_corrections','20261226000000_publication_lint','20261227000000_require_correction_backup','20261228000000_canonical_notes','20261229000000_compatible_edits'])
      await db.exec(await file('supabase/migrations/'+path+'.sql'));
    assert.deepEqual(await fingerprint(),before);
    assert.equal((await db.query('select public.editorial_schema_ready_v14() as ok')).rows[0].ok,true);
    stage = 'history';
    assert.ok(backup.history.includes('20261227000000_require_correction_backup'));
    assert.deepEqual(backup.auth_ids.sort(),backup.admin_users.map(x=>x.user_id).sort());
    stage = 'drafts';
    const tables = ['drafts','key_checks','operations','revisions','correction_backups'];
    for (const table of tables) {
      assert.ok(Array.isArray(backup[table]));
      for (const row of backup[table]) {
        const result = await db.query('insert into draft_internal.'+table+' as t select * from jsonb_populate_record(null::draft_internal.'+table+',$1::jsonb) returning to_jsonb(t)=to_jsonb(jsonb_populate_record(null::draft_internal.'+table+',$1::jsonb)) as ok',[JSON.stringify(row)]);
        assert.equal(result.rows[0].ok,true);
      }
    }
    for(const table of tables) {
      assert.equal((await db.query('select count(*)::int n from draft_internal.'+table)).rows[0].n,backup[table].length);
      if(table!=='revisions')assert.ok(backup[table].every(r=>backup.auth_ids.includes(r.owner_id)));
    }
    assert.ok(backup.drafts.every(d=>backup.key_checks.some(k=>k.owner_id===d.owner_id)));
    stage = 'relationships';
    await verifyRelationships(db);
    stage = 'audit';
    const counts={errors:0,warningOnly:0,notes:0,margins:0,formats:0,overLength:0,A:0,B:0,C:0,D:0,divergent:0};
    for(const {body} of backup.novels) {
      const a=auditArticle(body);
      counts[a.category[0]]++;
      if(a.errors)counts.errors++;else if(a.count)counts.warningOnly++;
      if(a.kinds.includes('脚注'))counts.notes++;
      if(a.kinds.includes('傍注'))counts.margins++;
      if(a.kinds.includes('書式'))counts.formats++;
      if(publicationErrors(body).some(p=>p.rule==='BODY_LENGTH'))counts.overLength++;
      const v=await db.query('select private.note_publication_valid($1) and private.format_publication_valid($1) as ok',[body]);
      if (v.rows[0].ok !== !publicationErrors(body).length) counts.divergent++;
    }
    await db.exec('set role anon');
    assert.equal((await db.query('select count(*)::int as n from public.novels where is_hidden')).rows[0].n,0);
    await assert.rejects(db.query('select 1 from draft_internal.correction_backups'));
    assert.equal(counts.divergent,0);
    const verified = !legacy && !decreases.length && !needsReview(differences,strict);
    if (!verified) process.exitCode=1;
    console.log(JSON.stringify({verified,legacy,comparison:!!previous,decreases,differences,liveRecovery:false,mode,version,novels:backup.novels.length,comments:backup.comments.length,missing:tables.filter(k=>!Array.isArray(backup[k])),counts}));
  } catch { console.log('failed at '+stage); process.exitCode=1; }
  finally { await db.close(); }
}
verify().catch(()=>{console.log('read failure');process.exitCode=1});
