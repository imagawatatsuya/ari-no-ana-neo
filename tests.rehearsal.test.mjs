import test from 'node:test';
import assert from 'node:assert/strict';
import { rehearse } from './scripts/verify-recovery.mjs';
import { sealDraft, unsealDraft } from './lib/adminDraftCrypto.ts';

test('isolated restore preserves hidden articles, comments and private rows across all migrations', async () => {
  const owner_id = crypto.randomUUID(), id = crypto.randomUUID(), date='2026-01-01T00:00:00Z';
  const password = crypto.randomUUID();
  const ciphertext = await sealDraft({body:'架空原稿'},password,id);
  const app = {
    admin_users:[{user_id:owner_id,created_at:date}],
    novels:[{id:'old',title:'旧作',author:'匿名',trip:null,body:'本文'.repeat(50001),date,view_count:0,
      is_hidden:true,description:null,is_ryuseigai:false,author_indent_mode:'raw',author_message:null}],
    comments:[{id:'c',novel_id:'old',name:'架空',text:'感想',date,vote:null}],
  };
  const encrypted = {
    key_checks:[{owner_id,ciphertext}],
    drafts:[{id,owner_id,revision:2,ciphertext,label_ciphertext:ciphertext,updated_at:date,trashed_at:null,published_id:'old',base_token:null}],
    revisions:[{draft_id:id,revision:1,ciphertext,label_ciphertext:ciphertext,saved_at:date}],
    operations:[{owner_id,operation_id:crypto.randomUUID(),draft_id:id,novel_id:'old'}],
    correction_backups:[{owner_id,operation_id:crypto.randomUUID(),novel_id:'old',ciphertext,created_at:date}],
  };
  await rehearse(app,encrypted);
  assert.deepEqual(await unsealDraft(ciphertext,password,id),{body:'架空原稿'});
  Object.assign(app.novels[0],{revision:3,trashed_at:date});
  encrypted.article_events=[{owner_id,operation_id:crypto.randomUUID(),novel_id:'old',previous_revision:2,previous_hidden:true,previous_archive:false,action:'trash',created_at:date}];
  await rehearse(app,encrypted);
  encrypted.operations[0].owner_id=crypto.randomUUID();
  await assert.rejects(rehearse(app,encrypted));
});
