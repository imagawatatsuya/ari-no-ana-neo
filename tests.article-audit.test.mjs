import test from 'node:test';
import assert from 'node:assert/strict';
import { collectArticles } from './lib/articlePages.ts';
import { auditArticle } from './lib/articleAudit.ts';
import { correctionPreview } from './lib/noteCorrection.ts';

test('audit distinguishes sound, convertible, ambiguous and broken notes', () => {
  const old = '[~水|水]\n[~水]: 説明';
  assert.equal(auditArticle('本文').category, 'A 正常');
  assert.equal(auditArticle(old).category, 'B 移行候補');
  assert.equal(correctionPreview(old, 0).after, '｜水[@]\n[@水]: 説明');
  assert.equal(auditArticle('[~水|火]\n[~水]: 説明').category, 'C 要確認');
  assert.equal(auditArticle('［＃ari:組版V1］\n［＃太字］本文').category, 'D 構造確認');
});
test('short pages are collected and missing, changing and duplicate results fail closed', async () => {
  const rows = ['a','b','c'].map(id => ({id,body:'本文'}));
  const ids = async () => ({data: rows, count: 3});
  await assert.rejects(collectArticles(async i => ({data: rows.slice(i,i+1),count:3}),
    async () => ({data: [...rows.slice(1), {id:'d'}],count:3})), /changed/);
  assert.deepEqual(await collectArticles(async i => ({data: rows.slice(i,i+1),count:3}), ids), rows);
  for (const bad of [{data:[],count:3},{data:rows.slice(0,1),count:3},{data:[],count:null},{data:[],count:1}])
    await assert.rejects(collectArticles(async i => i ? bad : {data:rows.slice(0,1),count:3}, ids));
});
