import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyDraft } from './lib/adminDraftCrypto.ts';
import { recoveryWriter, recoveries, readRecovery, removeRecovery } from './lib/adminRecovery.ts';
import { copySlots, legacyCandidates, sameDraftFields } from './lib/draftCopies.ts';

test('unlinked drafts remain candidates after rename, without mixing in source or tracked copies',async()=>{
  const source=crypto.randomUUID();
  const [tracked]=await copySlots(crypto.randomUUID(),source);
  const renamed={id:crypto.randomUUID(),title:'改題後'};
  const same={id:crypto.randomUUID(),title:'同名'};
  const rows=[renamed,{id:source,title:'同名'},{id:tracked,title:'同名'},same];
  assert.deepEqual(legacyCandidates(rows,source,'同名'),[same,renamed]);
  assert.equal(rows[0],renamed);
  const fields=emptyDraft();
  assert.ok(sameDraftFields(fields,{...fields,xHandle:'',xUrl:''}));
  for(const key of [...Object.keys(fields),'xHandle','xUrl'])
    assert.equal(sameDraftFields(fields,{...fields,[key]:'変更'}),false,key);
});

test('copy IDs stay compatible across releases and separate owners and sources', async () => {
  const owner='00000000-0000-4000-8000-000000000001';
  const source='00000000-0000-4000-8000-000000000002';
  const slots=await copySlots(owner,source);
  assert.equal(slots.length,100);
  assert.equal(slots[0],'c66b1e81-8853-849c-9fec-428457df61a8');
  assert.equal(slots[99],'e629a5c0-b09f-8c86-9208-c4202ed8531d');
  assert.equal(new Set([...slots,...await copySlots(source,source),...await copySlots(owner,owner)]).size,300);
});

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
  await assert.rejects(removeRecovery(row));
  assert.equal((await recoveries('admin-a')).rows.length,1);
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

test('discard exact sealed replicas, preserve different versions and refuse conflicts',async t=>{
  const row={id:'sim:one',version:'v1',updated:1,ciphertext:'simulated'};
  let db={...row};
  const key='ari-emergency-v1:sim:one:v1';
  const storage={getItem(k){return this[k]??null},removeItem(k){delete this[k]},[key]:JSON.stringify(row)};
  for(const [name,value] of Object.entries({localStorage:storage,IDBKeyRange:{bound(){}},indexedDB:{
    open(){
      const open={result:{close(){},transaction(){
        const tx={abort(){tx.onabort()},objectStore(){
          function request(result){
            const req={result};queueMicrotask(()=>{req.onsuccess();tx.oncomplete()});return req;
          }
          return {transaction:tx,getAll:()=>request(db?[db]:[]),get:()=>request(db),delete(){db=null}};
        }};return tx;
      }}};
      queueMicrotask(()=>open.onsuccess());return open;
    }
  }})){
    const previous=Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(()=>previous?Object.defineProperty(globalThis,name,previous):delete globalThis[name]);
  }
  assert.equal((await recoveries('sim')).rows.length,1);
  await removeRecovery(row);
  assert.equal((await recoveries('sim')).rows.length,0);
  storage[key]=JSON.stringify(row);
  db={...row,ciphertext:'other'};
  assert.equal((await recoveries('sim')).rows.length,2);
  await assert.rejects(removeRecovery(row));
  assert.ok(storage[key]); assert.ok(db);
  db={...row,version:'v2'};
  await removeRecovery(row);
  assert.equal(db.version,'v2');
  assert.equal((await recoveries('sim')).rows.length,1);
});

test('portable emergency draft contains no plaintext and requires the original owner and passphrase',async()=>{
  const {exportRescue,importRescue,rescueLimit}=await import('./lib/draftRescue.ts');
  const fields={...emptyDraft(),title:'synthetic-title',body:'校正中。\n\n末尾。'};
  const key=crypto.randomUUID();
  const file=await exportRescue(fields,'owner-a',key);
  assert.doesNotMatch(file,/synthetic-title|owner-a|校正中/);
  assert.deepEqual(await importRescue(file,'owner-a',key),fields);
  await assert.rejects(importRescue(file,'owner-b',key));
  await assert.rejects(importRescue(file,'owner-a','incorrect'));
  await assert.rejects(importRescue(file.slice(0,70),'owner-a',key));
  await assert.rejects(importRescue('x'.repeat(rescueLimit+1),'owner-a',key));
});
