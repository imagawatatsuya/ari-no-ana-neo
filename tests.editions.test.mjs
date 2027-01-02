import {reservedAuthor, profileError, profileFields} from './lib/authorProfile.ts';
import {emptyDraft} from './lib/adminDraftCrypto.ts';
import {exportRescue, importRescue} from './lib/draftRescue.ts';
import {migrations} from './scripts/verify-recovery.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';
test('public editions, private transitions, comments and exceptional powers',async t=>{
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

 await db.exec("create schema vault;create table vault.decrypted_secrets(id uuid,decrypted_secret text);insert into public.novels(id,title,body,author,is_hidden) values('100','test','first','a',false),('101','hidden','secret','a',true)");
 for(const m of migrations){
   if(m==='20270104000000_author_profiles') await db.exec("insert into public.novels(id,title,body,author) values('legacy','test','old','管　理人')");
   await db.exec(await file('./supabase/migrations/'+m+'.sql'));
 }
 const q=async sql=>(await db.query(sql)).rows;
 await t.test('anonymous posts, protected names and direct writes',async()=>{
   assert.deepEqual(await q("select author,x_handle from public.novels where id='legacy'"),[{author:'管　理人',x_handle:null}]);
   await db.exec("set role anon");
   const insert=(name,h=null)=>db.query("insert into public.novels(id,title,body,author,x_handle) values('anon','test','body',$1,$2)",[name,h]);
   for(const name of ['管理人',' 管　理 人','管\u200d理人','管\u{e0101}理人','管理人','管理人\u2800','管理人（＠abc）']){
     assert.equal(reservedAuthor(name),true,name);
     await assert.rejects(insert(name),{code:'42501'});
   }
   await assert.rejects(insert('筆名','@abc'),{code:'42501'});
   await assert.rejects(q("update public.novels set x_handle='@abc' where id='100'"),{code:'42501'});
   await db.exec("set role authenticated");
   await assert.rejects(insert('管理人'),{code:'42501'});
   await assert.rejects(q("select public.admin_correct_novel('100','{}','{\"xHandle\":\"@abc\"}','',gen_random_uuid(),'apply')"),{code:'42501'});
   await db.exec("set role anon");
   await insert('名無し');
   await db.exec("reset role");
 });
 const list=async()=> (await q("select public.read_editions('100',array[1,2]) data"))[0].data.versions;
 await db.exec("set role anon");
 assert.equal((await list())[0].kind,'start');
 assert.equal((await q("select public.read_editions('101') data"))[0].data,null);
 await assert.rejects(q("select * from private.editions"));
 await assert.rejects(q("select public.read_editions('100','{}',false,true)"));
 await db.exec("reset role;update public.novels set view_count=2;update public.novels set is_hidden=true;update public.novels set body='secret2' where id='100';update public.novels set body='second',is_hidden=false where id='100';update public.novels set body='second' where id='100'");
 assert.deepEqual((await list()).map(x=>x.doc.body),['second','first']);
  const owner = '00000000-0000-0000-0000-000000000001';
  const other = '00000000-0000-0000-0000-000000000002';
  const sid = '00000000-0000-0000-0000-000000000003';
  await db.exec(`insert into auth.users values ('${owner}'),('${other}');
    insert into public.admin_users(user_id) values ('${owner}'),('${other}');
    insert into auth.sessions values ('${sid}','${owner}');
    set role authenticated;
    select set_config('request.jwt.claim.sub','${owner}',false);select set_config('request.jwt.claims',jsonb_build_object('session_id','${sid}')::text,false);`);
 await t.test('admin publication, correction, clear and edition restore',async ctx=>{
   await db.exec(`reset role;
    insert into vault.decrypted_secrets values ('${sid}',repeat('a',64));
    insert into draft_internal.keyring values ('${owner}','${sid}',repeat('x',129),sha256(convert_to(repeat('a',64),'UTF8')));
    insert into draft_internal.key_checks values ('${owner}',repeat('x',64));
    set role authenticated;
    select set_config('request.jwt.claims',jsonb_build_object('session_id','${sid}','amr',jsonb_build_array(jsonb_build_object('method','password','timestamp',extract(epoch from now())::bigint)))::text,false)`);
   const cipher='ari2:-----BEGIN PGP MESSAGE-----fixture';
   const call=async(sql,params)=>(await db.query('select public.'+sql+' as v',params)).rows[0].v;
   await ctx.test('a recycled copy slot rejects stale writes under the row lock',async()=>{
     const id='00000000-0000-8000-8000-000000000004';
     const create=label=>call("admin_draft_action('create',$1,null,$2,$2)",[id,label]);
     const change=(action,rev,label)=>call("admin_draft_action($1,$2,$3,$4,$4,null,null,$5)",
       [action,id,rev,cipher+'next',JSON.stringify({expectedCopyLabel:label})]);
     await create(cipher);
     await change('trash',1,cipher);
     await change('delete',2,cipher);
     await create(cipher+'new');
     for(const action of ['save','autosave','publish','trash'])
       await assert.rejects(change(action,1,cipher),{code:'40001'});
     await assert.rejects(change('save',1,undefined),{code:'40001'});
     await change('trash',1,cipher+'new');
     for(const action of ['delete','restore']) await assert.rejects(change(action,2,cipher),{code:'40001'});
     await change('restore',2,cipher+'new');
     assert.equal((await change('save',3,cipher+'new')).revision,4);
   });
   const d=await call("admin_draft_action('create',null,null,$1,$1)",[cipher]);
   const base={title:'test',body:'body',author:'管理人',authorIndentMode:'none'};
   const profile=profileFields('@abc');
   const publish=p=>call("admin_draft_action('publish',$1,1,null,null,gen_random_uuid(),null,$2)",[d.id,JSON.stringify({...base,...p})]);
   for(const p of [{xHandle:'@abc'},{xUrl:profile.xUrl},{xHandle:'@home',xUrl:'https://x.com/home'},
      ...['http://x.com/abc','https://x.com/other','https://x.com/abc/','https://x.com/abc?q','https://x.com.evil/abc','javascript:alert(1)'].map(xUrl=>({...profile,xUrl}))]){
     assert.ok(profileError(p));
     await assert.rejects(publish(p),{code:'22023'});
   }
   const {novelId:id}=await publish(profile);
   const detail=await call("admin_article_page(0,$1)",[[id]]);
   assert.equal(detail.items[0].x_handle,'@abc');
   const read=()=>call("read_editions($1,array[1,2],false,true)",[id]);
   const expected={...base,...profile,description:'',authorMessage:'',isHidden:false,isRyuseigai:false,revision:1};
   const correct=(before,after)=>call("admin_correct_novel($1,$2,$3,$4,gen_random_uuid(),'apply')",[id,JSON.stringify(before),JSON.stringify(after),cipher]);
   const unrelated=(await q("select author,title,body,revision,is_hidden,author_indent_mode from public.novels where id='anon'"))[0];
   const before={author:unrelated.author,title:unrelated.title,body:unrelated.body,revision:unrelated.revision,
     authorIndentMode:unrelated.author_indent_mode??'raw',description:'',authorMessage:'',isHidden:unrelated.is_hidden,isRyuseigai:false};
   await call("admin_correct_novel('anon',$1,$2,$3,gen_random_uuid(),'apply')",
     [JSON.stringify(before),JSON.stringify({...before,title:'校正済み'}),cipher]);
   assert.deepEqual(await q("select author,x_handle from public.novels where id='anon'"),[{author:'名無し',x_handle:null}]);
   const pen={...expected,author:'ペンネーム',xHandle:'',xUrl:''};
   await assert.rejects(correct(expected,{...pen,xHandle:'@bad'}),{code:'22023'});
   await correct(expected,pen);
   await assert.rejects(correct(expected,pen),{code:'40001'});
   const {versions,revision}=await read();
   assert.equal(versions[0].doc.author,pen.author);
   assert.equal(versions[0].doc.xHandle,undefined);
   assert.equal(versions[1].doc.xUrl,profile.xUrl);
   await call("manage_edition($1,1,$2,$3,'restore')",[id,revision,versions[1].stamp]);
   const row=(await db.query("select author,x_handle from public.novels where id=$1",[id])).rows[0];
   assert.deepEqual(row,{author:'管理人',x_handle:'@abc'});
   const restored=await read();
   const original=restored.versions.find(v=>v.num===1);
   const redact=p=>call("manage_edition($1,1,$2,$3,'redact',$4)",[id,restored.revision,original.stamp,JSON.stringify(p)]);
   await assert.rejects(redact(profile),{code:'22023'});
   await redact({removeProfile:'yes'});
   assert.equal((await read()).versions.find(v=>v.num===1).doc.xHandle,undefined);
   const fresh={...expected,revision:restored.revision};
   await correct(fresh,{...base,author:'新しい筆名'});
   assert.deepEqual(await q("select author,x_handle from public.novels where author='新しい筆名'"),[{author:'新しい筆名',x_handle:'@abc'}]);
   await correct({...fresh,author:'新しい筆名',revision:fresh.revision+1},{...base,author:'新しい筆名',xHandle:'',xUrl:''});
   assert.deepEqual(await q("select x_handle from public.novels where author='新しい筆名'"),[{x_handle:null}]);
   assert.equal((await q("select public.editorial_schema_ready_v20() ok"))[0].ok,true);
 });
 const manage=async (action,num=1)=>q("select public.manage_edition('100',"+num+",(public.read_editions('100','{}',false,true)->>'revision')::bigint,(public.read_editions('100','{}',false,true)->'versions'->"+(num===1?"-1":"0")+"->>'stamp')::uuid,'"+action+"','{\"body\":\"redacted\"}')");
 await assert.rejects(q("select public.manage_edition('100',1,0,gen_random_uuid(),'delete')"));
 await db.exec("reset role;update public.novels set is_ryuseigai=true where id='100';set role anon");
 assert.equal((await q("select public.read_editions('100',array[1,2]) data"))[0].data,null);
 const archive=(await q("select public.read_editions('100',array[1,2],true) data"))[0].data;
 assert.equal(archive.versions.length,2);
 assert.ok(archive.versions.every(e=>!e.stamp&&!e.restricted));
 await assert.rejects(q("select public.read_editions('100',array[1,2,3],true)"));
 await db.exec("reset role;update public.novels set is_ryuseigai=false where id='100';set role authenticated");
 await manage('restrict');assert.equal((await list()).length,1);
 await assert.rejects(q("insert into public.comments(id,novel_id,name,text,edition_no) values('90','100','a','b',1)"));
 await manage('redact');await manage('allow');await manage('restore');
 assert.equal((await list()).length,3);
 await manage('restrict',3);
 await assert.rejects(db.exec("reset role;update public.novels set is_hidden=false where id='100'"));
 await db.exec("set role authenticated");
 await manage('allow',3);
 await db.exec("reset role;update public.novels set is_hidden=false where id='100';set role authenticated");
 await manage('delete');assert.equal((await list()).length,2);
 assert.equal((await q("select public.editorial_schema_ready_v19() ok"))[0].ok,true);
 await db.exec("reset role;alter table public.comments drop constraint comments_novel_id_fkey;alter table public.comments add foreign key(novel_id) references public.novels(id);insert into public.comments(id,novel_id,name,text,edition_no) values('91','100','a','b',3);update public.novels set is_hidden=true,trashed_at=now() where id='100';set role authenticated");
 assert.equal((await q("select public.read_editions('100',array[2,3]) data"))[0].data,null);
 await manage('purge',3);
 await db.exec('reset role');
 assert.equal((await q("select count(*) n from private.editions where novel_id='100' and manuscript is not null"))[0].n,0);
 await assert.rejects(db.exec("insert into public.novels(id,title,author,body) values('100','test','a','reuse')"));
 await db.exec("alter table public.novels disable trigger guard_author");
 assert.equal((await q("select public.editorial_schema_ready_v20() ok"))[0].ok,false);

});

test('encrypted rescue accepts legacy drafts and preserves optional X fields',async()=>{
  for(const fields of [emptyDraft(),{...emptyDraft(),author:'筆名',...profileFields('@abc')}]){
    const encrypted=await exportRescue(fields,'test','fixture');
    assert.deepEqual(await importRescue(encrypted,'test','fixture'),fields);
  }
});
