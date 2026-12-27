import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotDiff,needsReview} from './scripts/snapshot-diff.mjs';

test('generation checks catch substitutions, edits, rollbacks and keep logs aggregate',()=>{
  const row={id:'private-id',body:'private-body',revision:4,is_hidden:true,view_count:2};
  const diff=patch=>snapshotDiff({novels:[row]},{novels:[{...row,...patch}]});
  assert.deepEqual(diff({view_count:4}),{});
  assert.equal(diff({revision:3}).novels.rollback,1);
  assert.equal(diff({is_hidden:false}).novels.visibility,1);
  for(const patch of [{id:'other'},{body:'private-body2'},{trashed_at:'now'},{author:'other'}]){
    const report=diff(patch);
    assert.ok(needsReview(report));
    assert.doesNotMatch(JSON.stringify(report),/private|other/);
  }
  assert.throws(()=>snapshotDiff({},{novels:[row,row]}));
  assert.ok(needsReview(snapshotDiff({comments:[{id:'x'}]},{comments:[{id:'y'}]})));
  assert.ok(needsReview(snapshotDiff({},{drafts:[row]}),true));
  assert.ok(needsReview(snapshotDiff({key_checks:[{owner_id:'x',ciphertext:'1'}]},{key_checks:[{owner_id:'x',ciphertext:'2'}]})));
});
