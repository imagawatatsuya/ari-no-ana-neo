import { compatibleEdit } from './lib/compatibleEdit.ts';
import { publicationErrors } from './lib/manuscriptValidation.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { sealDraft, unsealDraft } from './lib/adminDraftCrypto.ts';

test('draft encryption authenticates context and rejects incorrect passwords', async () => {
  const secret = 'test-only-password-12345';
  const cipher = await sealDraft({ body: 'PRIVATE-CANARY' }, secret, 'owner/id/body');
  assert.ok(!cipher.includes('PRIVATE-CANARY'));
  assert.deepEqual(await unsealDraft(cipher, secret, 'owner/id/body'), { body: 'PRIVATE-CANARY' });
  await assert.rejects(unsealDraft(cipher, secret, 'other/id/body'));
  await assert.rejects(unsealDraft(cipher, 'wrong-password', 'owner/id/body'));
});

test('private draft RPC isolates owners and publishes only checked revisions', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key, user_id uuid);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb$$;
    grant usage on schema auth, public to anon, authenticated;
    grant execute on all functions in schema auth to anon, authenticated;
  `);
  const file = async path => readFile(new URL(path, import.meta.url), 'utf8');
  await db.exec((await file('./supabase_schema_v2.sql')).replace('create extension if not exists pgcrypto;', ''));
  // Seed a historic row in the isolated database only.
  await db.exec('alter table public.novels drop constraint novels_body_length');
  const historical = '旧文'.repeat(50001) + '[~1]\n[~1]: 説明';
  await db.query("insert into public.novels(id,title,author,body) values ('historic','旧作','作者',$1)",[historical]);
  await db.exec(await file('./supabase/migrations/20261022_public_access_hardening.sql'));
  await db.exec(await file('./supabase/migrations/20261022_security_attestation.sql'));
  await db.exec(await file('./supabase/migrations/20261121055457_ryuseigai_read_only.sql'));
  await db.exec(await file('./supabase/migrations/20261222000000_admin_drafts.sql'));
  await db.exec(await file('./supabase/migrations/20261223000000_safe_admin_mutations.sql'));
  await db.exec(await file('./supabase/migrations/20261225000000_safe_corrections.sql'));
  await db.exec(await file('./supabase/migrations/20261226000000_publication_lint.sql'));
  const owner = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  const sid = '00000000-0000-0000-0000-000000000003';
  await db.exec(`insert into auth.users values ('${owner}'),('${other}');
    insert into public.admin_users(user_id) values ('${owner}'),('${other}');
    insert into auth.sessions values ('${sid}','${owner}');
    set role authenticated;
    select set_config('request.jwt.claim.sub','${owner}',false);
    select set_config('request.jwt.claims',jsonb_build_object('session_id','${sid}',
      'amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from now())::bigint)))::text,false);`);
  const rpc = async sql => (await db.query('select public.admin_draft_action(' + sql + ') as value')).rows[0].value;
  await rpc("'key_register',null,null,'012345678901234567890123'");
  const d = await rpc("'create',null,null,'012345678901234567890123','012345678901234567890123'");
  assert.equal((await rpc("'list'")).length, 1);
  await assert.rejects(db.exec('select * from draft_internal.drafts'), /permission denied/);
  await assert.rejects(rpc("'save','"+d.id+"',0,'012345678901234567890123','012345678901234567890123'"), /revision_conflict/);
  const publication = JSON.stringify({ title: '公開テスト', body: '本文', author: '作者', authorIndentMode: 'none' });
  const op = '00000000-0000-0000-0000-000000000005';
  await db.exec(`select set_config('request.jwt.claims','{"session_id":"${sid}"}',false)`);
  const publish = () => rpc(`'publish','${d.id}',1,null,null,'${op}',null,'${publication}'::jsonb`);
  await assert.rejects(publish(), /reauth_required/);
  await db.exec(`select set_config('request.jwt.claims',
   jsonb_build_object('session_id','${sid}','amr',jsonb_build_array(jsonb_build_object(
    'method','password','timestamp',extract(epoch from now())::bigint)))::text,false)`);
  const published = await publish();
  assert.ok(published.novelId);
  assert.equal((await rpc(`'result',null,null,null,null,'${op}'`)).novelId, published.novelId);
  await assert.rejects(publish(), /revision_conflict/);
  assert.equal((await db.query('select public.security_health() as ok')).rows[0].ok, true);
  const mutate = (operation, patch, expected = null) => db.query(
    'select public.admin_novel_mutate($1,$2,$3::jsonb,$4::jsonb) as ok',
    [published.novelId, operation, JSON.stringify(expected), JSON.stringify(patch)]);
  const initial = { title: '公開テスト', body: '本文', author: '作者', description: '', authorMessage: '' };
  await assert.rejects(db.exec(`update public.novels set title='direct' where id='${published.novelId}'`), /permission denied|insufficient_privilege/);
  assert.equal((await mutate('edit', { ...initial, title: '更新' }, initial)).rows[0].ok, true);
  await assert.rejects(mutate('edit', initial, initial), /publication_conflict/);
  await assert.rejects(mutate('bulk_hide', { ids: [published.novelId, 'missing'], value: true }), /not_found/);
  assert.equal((await mutate('edit', initial, { ...initial, title: '更新' })).rows[0].ok, true);
  assert.equal((await mutate('hide', { value: true })).rows[0].ok, true);
  assert.equal((await mutate('hide', { value: false })).rows[0].ok, true);
  const valid = async body => (await db.query('select private.note_publication_valid($1) as ok', [body])).rows[0].ok;
  await db.exec('reset role');
  for (const body of ['｜甲[^]。\n[^甲]: 説明', '［甲］[@]。\n[@甲]: 説明', '｜漢字《かんじ》[^漢字]\n[^漢字]: 説明', '普通の本文']) assert.equal(await valid(body), true, body);
  for (const body of ['｜甲[^乙]\n[^乙]: 説明', '｜甲[@乙]\n[@乙]: 説明', '｜甲[^]', '｜甲[^]\n[^甲]: ', '｜甲[^]\n[^甲]: A\n[^甲]: B']) assert.equal(await valid(body), false, body);
  const formatValid = async body => (await db.query('select private.format_publication_valid($1) as ok', [body])).rows[0].ok;
  const header = '［＃ari:組版V1］\n';
  assert.equal(await formatValid(header + '［＃ari:引用］引用［＃ari:引用終わり］\n［＃ari:出典］資料［＃ari:出典終わり］'), true);
  assert.equal(await formatValid(header + '［＃ari:出典］資料［＃ari:出典終わり］'), false);
  assert.equal(await formatValid(header + '［＃太字］本文'), false);
  await db.exec('set role authenticated');
  const snapshot = { title: '公開テスト', body: '本文', author: '作者', description: '', authorMessage: '',
    authorIndentMode: 'none', isHidden: false, isRyuseigai: false };
  const correct = (expected, patch, operation = op, action = 'apply') => db.query(
    'select public.admin_correct_novel($1,$2::jsonb,$3::jsonb,$4,$5::uuid,$6) as value',
    [published.novelId, JSON.stringify(expected), JSON.stringify(patch), 'encrypted-backup-0123456789', operation, action]);
  await assert.rejects(correct({ ...snapshot, title: '古い' }, snapshot), /publication_conflict/);
  const correctionOp = '00000000-0000-0000-0000-000000000006';
  assert.equal((await correct(snapshot, { ...snapshot, title: '校正' }, correctionOp)).rows[0].value.done, true);
  assert.equal((await correct(snapshot, snapshot, correctionOp, 'result')).rows[0].value.done, true);
  const listing = await db.query("select public.admin_correct_novel('0','{}','{}','',$1::uuid,'list') as value", [correctionOp]);
  assert.equal(listing.rows[0].value[0].op, correctionOp);
  assert.equal((await correct(snapshot, snapshot, correctionOp, 'restore')).rows[0].value.ciphertext, 'encrypted-backup-0123456789');
  assert.equal((await correct(snapshot, snapshot, correctionOp)).rows[0].value.done, true);
  await assert.rejects(correct({ ...snapshot, title: '校正' }, { ...snapshot, body: '｜甲[^乙]\n[^乙]: 説明' },
    '00000000-0000-0000-0000-000000000007'), /note_publication_invalid/);
  await assert.rejects(db.exec('select * from draft_internal.correction_backups'), /permission denied/);
  await db.exec(`select set_config('request.jwt.claims','{"session_id":"${sid}"}',false)`);
  await assert.rejects(correct(snapshot, snapshot, correctionOp, 'restore'), /reauth_required/);
  await assert.rejects(db.exec('set role anon; select public.admin_novel_mutate(null,\'delete\')'), /permission denied/);
  await db.exec(`reset role; update public.novels set title='公開テスト' where id='${published.novelId}';
    set role authenticated;
    select set_config('request.jwt.claims',jsonb_build_object('session_id','${sid}',
      'amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from now())::bigint)))::text,false);`);
  const update = () => rpc(`'publish','${d.id}',2,null,null,'00000000-0000-0000-0000-000000000006',null,'${publication}'::jsonb`);
  assert.equal((await update()).novelId, published.novelId);
  await db.exec(`reset role; update public.novels set title='別の編集' where id='${published.novelId}'; set role authenticated;`);
  await assert.rejects(rpc(`'publish','${d.id}',3,null,null,'00000000-0000-0000-0000-000000000007',null,'${publication}'::jsonb`), /publication_conflict/);
  await db.exec('reset role; delete from auth.sessions; set role authenticated');
  await assert.rejects(rpc("'list'"), /insufficient_privilege/);
  await db.exec('reset role; alter table draft_internal.drafts disable row level security');
  assert.equal((await db.query('select public.security_health() as ok')).rows[0].ok, false);
  await db.exec(`alter table draft_internal.drafts enable row level security;
    insert into auth.sessions values ('${sid}','${owner}'); set role authenticated;`);
  await db.exec(`reset role; insert into auth.sessions values ('00000000-0000-0000-0000-000000000004','${other}');
    set role authenticated; select set_config('request.jwt.claim.sub','${other}',false);
    select set_config('request.jwt.claims','{"session_id":"00000000-0000-0000-0000-000000000004"}',false);`);
  assert.deepEqual(await rpc("'list'"), []);
  await assert.rejects(rpc("'get','"+d.id+"'"), /permission denied|insufficient_privilege/);
  await db.exec('reset role; set role anon');
  await assert.rejects(rpc("'list'"), /permission denied/);
  await db.exec('reset role');
  await db.exec(await file('./supabase/migrations/20261227000000_require_correction_backup.sql'));
  const beforeLint = (await db.query('select * from public.novels order by id')).rows;
  await db.exec(await file('./supabase/migrations/20261228000000_canonical_notes.sql'));
  assert.deepEqual((await db.query("select * from public.novels order by id")).rows, beforeLint);
  const cases = [
    ['文'.repeat(100001),false], ['文'.repeat(99999)+'🌸',true],
    ['[~乙|甲]\n[~乙]: 説明',false], ['[~甲|甲]\n[~甲]: 説明',false],
    ['［｜夏目《なつめ》｜漱石《そうせき》］［＠］\r\n［＠夏目漱石］：説明',true],
    ['｜甲[^][@乙]\n[^甲]: A\n[@乙]: B',false], ['［｜甲《あ］[^]\n[^甲]: A',false],
    ['｜甲[^]\n[^甲]: A\n[^甲]: B',false], ['［＃太字］未閉じ',true],
    [header+'［＃太字］文［＃太字終わり］',true], [header+'［＃太字］［＃傍点］文［＃太字終わり］',false],
    ['｜語[^]。'.repeat(12000)+'\n[^語]: 説明',true],
  ];
  for (const kind of ['@','^']) {
    for (const term of ['｜甲','｜甲《こう》','［甲］']) {
      for (const name of ['','甲','乙']) cases.push([term+'['+kind+name+']\n['+kind+'甲]: 説明',!name]);
    }
    for (const space of ['', '\n','\t\r\n　','\u00a0','\ufeff']) {
      cases.push(['｜甲['+kind+']\n['+kind+'甲]: '+space,false],
        [header+'［＃太字］'+space+'［＃太字終わり］',false]);
    }
  }
  for (const [body, expected] of cases) {
    assert.equal(!publicationErrors(body).length, expected, body.slice(0,50));
    assert.equal(await valid(body) && await formatValid(body), expected, body.slice(0,50));
  }
  assert.equal((await db.query('select public.correction_schema_ready() as ok')).rows[0].ok, true);
  await db.exec(await file('./supabase/migrations/20261229000000_compatible_edits.sql'));
  const ready = async () => (await db.query('select public.editorial_schema_ready_v14() as ok')).rows[0].ok;
  assert.ok(await ready());
  assert.deepEqual((await db.query("select * from public.novels order by id")).rows, beforeLint);
  await db.exec('begin; alter table public.novels disable trigger guard_note_publication');
  assert.equal(await ready(),false);
  await db.exec('rollback; begin; alter table draft_internal.correction_backups disable row level security');
  assert.equal(await ready(),false);
  await db.exec('rollback');
  const old = '誤字｜甲[^乙]。\n[^乙]: 説明';
  const badFormat = '［＃ari:組版V1］\n誤字［＃太字］文［＃太字終わり］［＃傍点］';
  const long = '文'.repeat(100001);
  for(const [a,b,ok] of [
    [badFormat,badFormat.replace('誤字','校正'),true],
    [badFormat,badFormat.replace('文',''),false],
    [badFormat,badFormat+'［＃太字］',false],
    ['水[~1]\n[~1]: 水','川[~1]\n[~1]: 水',false],
    ['前。水[^1]','後。水[^1]',true],
    [old,old.replace('誤字','訂正'),true], [old,old.replace('甲','丙'),false],
    [old,old.replace('説明',''),false],[old,'｜甲[^]\n[^甲]: 説明',true],
    ['本文',old,false],['水[~1]\n[~1]: 水','水[~1]。\n[~1]: 水',true],
    ['｜水[@]\n[@水]: 水','｜水[@水]\n[@水]: 水',false],
    [long,long+'続',false],[long,'章'+long.slice(1),true],[long,long.slice(1),true],
    [long,long.slice(1)+'[^]',false],[old,old.replace('。','。[@]'),false],
    [old,old.replace('誤字','訂正').replaceAll('\n','\r\n'),true],
    [old,old.replace('誤字','訂正').replace('乙','丙'),false],
  ]) {
    assert.equal(compatibleEdit(a,b),ok);
    assert.equal((await db.query('select private.compatible_edit($1,$2) ok',[a,b])).rows[0].ok,ok);
  }
  await assert.rejects(db.query("insert into public.novels(id,title,author,body) values ('too-long','x','y',$1)",[long]),/body_length/);
  await db.exec('set role anon');
  assert.equal(await ready(),true);
  await assert.rejects(db.query("select private.compatible_edit('a','b')"),/permission denied/);
  await db.exec('reset role');
  await db.exec('set role authenticated');
  await assert.rejects(mutate('edit', initial, initial), /insufficient_privilege|permission denied/);
  await db.exec(`select set_config('request.jwt.claim.sub','${owner}',false);
    select set_config('request.jwt.claims',jsonb_build_object('session_id','${sid}',
      'amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from now())::bigint)))::text,false);`);
  await assert.rejects(rpc(`'publish','${d.id}',3,null,null,'00000000-0000-0000-0000-000000000008',null,'${publication}'::jsonb`), /correction_editor_required/);
  const prior = {...snapshot, title: '旧作', body: historical, authorIndentMode: 'raw'};
  const revised = {...prior, body: historical.replace('旧文','校正')};
  const change = (a,b) => db.query("select public.admin_correct_novel('historic',$1::jsonb,$2::jsonb,'encrypted-test-backup-value',gen_random_uuid(),'apply') as response",
    [JSON.stringify(a),JSON.stringify(b)]);
  assert.equal((await change(prior,revised)).rows[0].response.done,true);
  await assert.rejects(change(revised,{...revised,body:revised.body+'追加'}),/note_publication_invalid/);
  await assert.rejects(change(revised,{...revised,body:revised.body.replace('[~1]','[~2]')}),/note_publication_invalid/);
  await db.exec('reset role');
  assert.equal((await db.query("select count(*)::int n from draft_internal.correction_backups where novel_id='historic'")).rows[0].n,1);
  assert.equal((await db.query("select body from public.novels where id='historic'")).rows[0].body,revised.body);


  const before = (await db.query('select * from public.novels order by id')).rows;
  await db.exec(await file('./supabase/migrations/20261230000000_editorial_guardrails.sql'));
  assert.deepEqual((await db.query('select * from public.novels order by id')).rows.map(({revision,trashed_at,...r})=>r),before);
  await db.exec("insert into public.comments(id,novel_id,name,text,date) values('keep','historic','N','保全',now()); set role authenticated");
  const page = async () => (await db.query('select public.admin_article_page(0) as p')).rows[0].p.items;
  assert.ok((await page()).every(x=>x.body===null));
  await db.exec('reset role');
  await db.exec(await file('./supabase/migrations/20261231000000_publishing_safety.sql'));
  await db.exec('set role authenticated');
  await db.exec('reset role');
  await db.exec(await file('./supabase/migrations/20270101000000_receipt_integrity.sql'));
  await db.exec('set role authenticated');
  const expected = {id:'historic',revision:1,comments:1,hidden:false,archive:false};
  const state = (action,row=expected) => db.query("select public.admin_novel_mutate('historic',$1,$2::jsonb,$3::jsonb)",
    [action,JSON.stringify(Array.isArray(row)?row:[row]),JSON.stringify({op:crypto.randomUUID(),value:true})]);
  await assert.rejects(state('delete'));
  await assert.rejects(state('trash',{...expected,comments:0}),/publication_conflict/);
  await assert.rejects(state('bulk_hide',[expected,{...expected,id:'missing'}]),/publication_conflict/);
  await assert.rejects(db.exec("delete from public.novels where id='historic'"),/permission denied/);
  await assert.rejects(change(revised,revised),/publication_conflict/);
  await assert.rejects(state('bulk_hide',[expected,expected]),/publication_conflict/);
  await state('trash');
  const receipts = async()=> (await db.query('select public.admin_receipt_page() as rows')).rows[0].rows;
  const [receipt]=await receipts();
  assert.equal(receipt.action,'trash');
  assert.deepEqual([receipt.after_revision,receipt.after_hidden,receipt.after_archive,receipt.after_trash,receipt.batch_size],[2,true,false,true,1]);
  assert.ok(!('body' in receipt) && !('owner_id' in receipt));
  await assert.rejects(db.query("select public.admin_novel_mutate('historic','restore',$1::jsonb,$2::jsonb)",
    [JSON.stringify([{...expected,revision:2,hidden:true}]),JSON.stringify({op:receipt.operation_id})]),/publication_conflict/);
  await assert.rejects(state('hide'),/publication_conflict/);
  assert.ok((await page()).find(x=>x.id==='historic').trashed_at);
  await db.exec('set role anon');
  await assert.rejects(page(),/permission denied/);
  assert.equal((await db.query("select * from public.comments where novel_id='historic'")).rows.length,0);
  assert.equal((await db.query("select * from public.novels where id='historic'")).rows.length,0);
  await db.exec('set role authenticated');
  await state('restore',{...expected,revision:2,hidden:true});
  const restored=(await page()).find(x=>x.id==='historic');
  const latest={...revised,revision:3,isHidden:true};
  assert.equal((await change(latest,{...latest,title:'新版'})).rows[0].response.done,true);
  await assert.rejects(change(latest,latest),/publication_conflict/);
  assert.ok(restored.is_hidden && !restored.trashed_at && restored.revision===3 && restored.comment_count===1);
  await db.exec('reset role');
  assert.equal((await db.query("select body from public.novels where id='historic'")).rows[0].body,revised.body);
  assert.equal((await db.query('select count(*)::int n from draft_internal.article_events')).rows[0].n,2);
  await db.exec('set role anon');
  await assert.rejects(receipts(),/permission denied/);
  await db.exec("reset role; insert into public.novels(id,title,body,author,date) select 'batch-'||i,'sample','sample','sample',now() from generate_series(1,100) i; set role authenticated");
  await state('bulk_hide',Array.from({length:100},(_,i)=>({...expected,id:'batch-'+(i+1)})));
  const batch=(await receipts()).filter(r=>r.action==='bulk_hide');
  assert.equal(batch.length,100);
  assert.ok(batch.every(r=>r.batch_size===100 && r.after_hidden && r.after_revision===2));
  await db.exec("reset role; create schema vault;create table vault.decrypted_secrets(id uuid,decrypted_secret text)");
  await db.exec(await file('./supabase/migrations/20270102000000_managed_manuscripts.sql'));
  await db.exec("set role anon");
  await assert.rejects(db.query('select public.admin_manuscript_key()'));
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select public.admin_manuscript_key()'));
  await db.exec("reset role;insert into vault.decrypted_secrets values(gen_random_uuid(),repeat('a',64));insert into draft_internal.keyring select auth.uid(),id,repeat('b',160),sha256(convert_to(decrypted_secret,'UTF8')) from vault.decrypted_secrets;set role authenticated");
  assert.equal((await db.query('select length(public.admin_manuscript_key()) n')).rows[0].n,64);
  await assert.rejects(db.query('select * from draft_internal.keyring'));
  const managed="'ari2:-----BEGIN PGP MESSAGE-----synthetic'";
  const fresh=await rpc("'create',null,null,"+managed+","+managed);
  assert.equal(fresh.revision,1);
  await assert.rejects(rpc("'save','"+fresh.id+"',1,'invalid-old-ciphertext','invalid-old-ciphertext'"));
  assert.equal((await rpc("'get','"+fresh.id+"'")).revision,1);
  await db.exec("reset role;update vault.decrypted_secrets set decrypted_secret=repeat('b',64);set role authenticated");
  await assert.rejects(rpc("'save','"+fresh.id+"',1,"+managed+","+managed));
  await db.exec("reset role;update vault.decrypted_secrets set decrypted_secret=repeat('a',64);set role authenticated");
  await assert.rejects(rpc("'create',null,null,'012345678901234567890123','012345678901234567890123'"));
  await db.exec("reset role; delete from auth.sessions; set role authenticated");
  await assert.rejects(db.query('select public.admin_manuscript_key()'));
  await assert.rejects(receipts());
  assert.equal((await db.query("select id from public.novels where id='historic'")).rows.length,0);
  assert.equal((await db.query("select * from public.admin_users")).rows.length,0);
});
