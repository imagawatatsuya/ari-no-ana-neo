import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { snapshotFields, unpackSnapshot, compareGenerations } from './scripts/snapshot-format.mjs';
import * as reader from './lib/cache/novelReadCache.ts';
import * as list from './lib/cache/novelListCache.ts';
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';

test('no article, comment or list content can be retained in a shared cache', () => {
  assert.deepEqual(Object.keys(reader).sort(),['clearNovelReadCache','evictNovelReadCache','novelReadCacheRevision']);
  assert.deepEqual(Object.keys(list).sort(),['clearNovelListCache','listGeneration','novelListParamsKey']);
  const generation = list.listGeneration();
  list.clearNovelListCache();
  assert.notEqual(generation,list.listGeneration());
});

test('snapshot SQL bundles one generation, detects alterations and reports losses', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema extensions; create schema draft_internal; create schema auth; create schema private;
      create table auth.users(id uuid); create table public.admin_users(user_id uuid);
      create table private.editions(num int);create table private.app_migrations(version text);insert into private.app_migrations values ('20270103000000_public_editions'); insert into private.app_migrations values ('20270102000000_managed_manuscripts');
      create function extensions.dearmor(text) returns text language sql as $$select $1$$;
      create function extensions.pgp_pub_encrypt(text,text) returns bytea language sql as $$select convert_to($1,'UTF8')$$;
      create function security_health() returns boolean language sql as $$select true$$;`);
    for (const key of [...snapshotFields,'keyring','legacy_copies'].filter(k=>!['auth_ids','history','admin_users'].includes(k)))
      await db.exec('create table '+(['novels','comments'].includes(key)?'public':'draft_internal')+'.'+key+'(id int)');
    const sql = await readFile(new URL('./scripts/snapshot.sql.in',import.meta.url),'utf8');
    const take = async () => JSON.parse(Buffer.from((await db.query(sql)).rows[0].encrypted_backup,'base64').toString());
    await db.exec('insert into novels values(1)');
    const first = await unpackSnapshot(await take());
    await db.exec('delete from novels');
    const envelope = await take();
    const next = await unpackSnapshot(envelope);
    assert.deepEqual(compareGenerations(next,first),['novels']);
    assert.throws(()=>compareGenerations(first,next));
    assert.throws(()=>compareGenerations(next,next));
    await assert.rejects(unpackSnapshot({...envelope,payload:envelope.payload+' '}));
    const payload = JSON.stringify({...next.data,novels:[{id:9}]});
    await assert.rejects(unpackSnapshot({format:2,payload,sha256:createHash('sha256').update(payload).digest('hex')}));
    const {generation,created,counts,...legacy} = first.data;
    assert.equal((await unpackSnapshot(legacy)).legacy,true);
    await assert.rejects(unpackSnapshot({...legacy,unknown:[]}));
  } finally { await db.close(); }
});
