import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDraft } from './lib/adminDraftCrypto.ts';
import { recoveryWriter, recoveries, readRecovery, removeRecovery } from './lib/adminRecovery.ts';

test('superseded recovery cannot confirm a failed replacement; encrypted fallback is owner-bound', async () => {
  const secret = 'only-for-unit-test-1234';
  const snapshot = { fields: { ...emptyDraft(), body: 'PRIVATE-TEST' }, current: null, generation: 2 };
  const writer = recoveryWriter('admin-a');
  // Node has no IndexedDB. The replacement must fail even if sealing succeeded.
  const first = writer.save(snapshot, secret);
  const second = writer.save(snapshot, secret);
  assert.equal(await first, false);
  await assert.rejects(second);
  const local = await recoveries('admin-a');
  assert.equal(local.offline, true);
  assert.equal(local.rows.length, 1);
  const row = local.rows[0];
  assert.ok(!JSON.stringify(row).includes('PRIVATE-TEST'));
  assert.equal((await recoveries('admin-b')).rows.length, 0);
  await assert.rejects(readRecovery('admin-b', row, secret));
  await assert.rejects(readRecovery('admin-a', { ...row, version: 'different' }, secret));
  await assert.rejects(readRecovery('admin-a', row, 'wrong'));
  assert.deepEqual(await readRecovery('admin-a', row, secret), snapshot);
  await removeRecovery(row);
  assert.equal((await recoveries('admin-a')).rows.length, 0);
});

test('emergency storage survives reopening without exposing protected draft fields',async()=>{
  const previous=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  const storage={getItem(k){return this[k]??null},setItem(k,v){this[k]=v},removeItem(k){delete this[k]}};
  Object.defineProperty(globalThis,'localStorage',{value:storage,configurable:true});
  try {
    const writer=recoveryWriter('a'), password=crypto.randomUUID();
    const fields={...emptyDraft(),title:'secret-title',body:'hidden-content'};
    const copy={kind:'history',fields,current:null,generation:1};
    writer.leaving();
    assert.equal(await writer.save(copy,password),true);
    assert.doesNotMatch(JSON.stringify(storage),/secret-title|hidden-content|history/);
    const [row]=(await recoveries('a')).rows;
    assert.deepEqual(await readRecovery('a',row,password),copy);
    assert.equal((await recoveries('b')).rows.length,0);
    await writer.clear();
    assert.equal((await recoveries('a')).rows.length,0);
  } finally {
    if(previous)Object.defineProperty(globalThis,'localStorage',previous);
    else delete globalThis.localStorage;
  }
});
