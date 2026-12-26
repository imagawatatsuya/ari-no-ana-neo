import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, unlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { generateKey, encrypt, createMessage } from 'openpgp';
import { inventory } from './scripts/snapshot-inventory.mjs';

test('encrypted inventory is write-once and detects substitution and missing generations', async () => {
  const dir = await mkdtemp(join(tmpdir(),'ari-test-'));
  const path = join(dir,'test.pgp');
  try {
    const {publicKey} = await generateKey({userIDs:[{name:'fixture'}],format:'object'});
    const fixture = async () => encrypt({message: await createMessage({text:'fixture'}), encryptionKeys:publicKey, format:'binary'});
    await writeFile(path,await fixture());
    assert.equal(await inventory(dir,true),1);
    assert.equal(await inventory(dir),1);
    await assert.rejects(inventory(dir,true));
    await writeFile(path,await fixture());
    await assert.rejects(inventory(dir));
    await unlink(path);
    await assert.rejects(inventory(dir));
  } finally { await rm(dir,{recursive:true}); }
});
