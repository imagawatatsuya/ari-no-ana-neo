import test from 'node:test';
import assert from 'node:assert/strict';
import { migrations, verifyHistory } from '../scripts/verify-recovery.mjs';
import { needsReview, snapshotDiff } from '../scripts/snapshot-diff.mjs';

test('archive, latest and migration checks use independent targets', () => {
  const a = { history:migrations.slice(0,10) };
  const b = { history:migrations.slice(0,11), article_events:[] };
  const c = { history:migrations.slice(0,12), article_events:[] };
  const e = { history:migrations.slice(0,14), article_events:[] };
  const d = { history:migrations.slice(0,13), article_events:[] };
  assert.equal(verifyHistory(a),'v14');
  assert.equal(verifyHistory(b,'v14-v15',a),'v15');
  assert.equal(verifyHistory(c,'v15-v16',b),'v16');
  assert.equal(verifyHistory(d,'v16-v17',c),'v17');
  assert.equal(verifyHistory(e,'v17-v18',d),'v18');
  const f={history:migrations.slice(0,15),article_events:[],editions:[]};
  const g={...f,history:migrations.slice(0,16)};
  const h={...g,history:[...migrations]};
  assert.throws(()=>verifyHistory(f,'latest'));
  assert.throws(()=>verifyHistory(g,'latest'));
  assert.equal(verifyHistory(h,'latest'),'v21');
  assert.equal(verifyHistory(h,'v20-v21',g),'v21');
  assert.equal(verifyHistory(g,'v19-v20',f),'v20');
  assert.equal(verifyHistory(f,'v18-v19',e),'v19');
  assert.throws(()=>verifyHistory(d,'latest'));
  assert.throws(()=>verifyHistory(c,'latest'));
  assert.throws(()=>verifyHistory(b,'latest'));
  for (const [before,after] of [[b,b],[a,c],[c,b],[b,{history:c.history}],
      [b,{...c,history:[...b.history,'unknown']}],[{...b,history:[...a.history,a.history[0]]},c]]) {
    assert.throws(()=>verifyHistory(after,'v15-v16',before));
  }
  const row = {id:'synthetic',body:'one',is_hidden:true};
  for (const change of [{body:'two'},{is_hidden:false},{id:'other'}])
    assert.ok(needsReview(snapshotDiff({...b,novels:[row]}, {...c,novels:[{...row,...change}]}),true));
});
