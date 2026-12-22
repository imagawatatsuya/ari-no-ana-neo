import test from 'node:test';
import assert from 'node:assert/strict';
import { scopedStorageKey } from './lib/storageKey.ts';

test('development storage keys are separate and normal keys stay unchanged', () => {
  for (const key of ['bunsho_novels_v2', 'bunsho_admin_auth_v1', 'ari_post_draft_v1']) {
    assert.equal(scopedStorageKey(key, false), key);
    assert.equal(scopedStorageKey(key, true), `ryuseigai-dev:${key}`);
  }
});
