import test from 'node:test';
import assert from 'node:assert/strict';
import {draftChanges} from './lib/draftChanges.ts';
import {emptyDraft} from './lib/adminDraftCrypto.ts';
test('draft review preserves spaces, blank lines, note notation and each field',()=>{
  const a=Object.freeze({...emptyDraft(),body:'行頭\n\n同一\n｜注[^]\n'});
  const b=Object.freeze({...a,title:'別稿',body:'　行頭\n同一\n｜注[@]\n'});
  const changes=draftChanges(a,b);
  assert.deepEqual(changes.map(c=>c.field),['title','body','body']);
  assert.equal(changes[1].before,'行頭\n\n');
  assert.equal(changes[1].after,'　行頭\n');
  assert.equal(changes[2].line,4);
  assert.deepEqual(draftChanges(a,a),[]);
  const long={...a,body:'旧\n'.repeat(50000)};
  assert.equal(draftChanges(long,{...a,body:'新\n'.repeat(50000)})[0].before,long.body);
});
