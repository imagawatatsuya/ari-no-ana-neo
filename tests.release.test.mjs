import test from 'node:test';
import assert from 'node:assert/strict';
import { restrictedContent, restrictedPath } from './scripts/release-policy.mjs';

test('reject recovery materials and unpublished assets',()=>{
  for (const file of ['.env.local','a/.credentials.json','keys/A.ASC','trace.zip','a/test.har','playwright/.auth/state.json','snapshot-old.sql','x/snapshot.pgp','backup-key.json','a/ari-recovery.html','b/test-results/error.txt']) {
    assert.ok(restrictedPath(file,false));
  }
  for (const file of ['.env.example','schema.sql','assets/app.js.map','archive.zip']) {
    assert.equal(restrictedPath(file,false),false);
    assert.ok(restrictedPath(file,true));
  }
});
test('separate browser credentials from operator secrets',()=>{
  const jwt = role => 'eyJhbGci.' + Buffer.from(JSON.stringify({role})).toString('base64url') + '.fake';
  assert.ok(restrictedContent(jwt('service_role')));
  assert.ok(!restrictedContent(jwt('anon')));
  assert.ok(!restrictedContent('sb_publishable_'+'a'.repeat(32)));
  for (const prefix of ['sb_secret_','sbp_','ghp_','github_pat_','-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n','"encrypted_'+'backup":"']) {
    assert.ok(restrictedContent(prefix+'a'.repeat(40)));
  }
});
