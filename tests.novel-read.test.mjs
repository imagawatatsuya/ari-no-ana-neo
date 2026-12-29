import test from 'node:test';
import assert from 'node:assert/strict';

import { clearNovelReadCache, evictNovelReadCache, novelReadCacheRevision } from './lib/cache/novelReadCache.ts';
import { READ_COMMENT_COLUMNS, READ_NOVEL_COLUMNS } from './features/novels/novelSummaries.ts';

test('invalidation changes the generation so older requests cannot refill the cache', () => {
  const before = novelReadCacheRevision('n1');
  const unrelated = novelReadCacheRevision('n2');
  evictNovelReadCache('n1');
  assert.notEqual(novelReadCacheRevision('n1'), before);
  assert.equal(novelReadCacheRevision('n2'), unrelated);
  const after = novelReadCacheRevision('n1');
  clearNovelReadCache();
  assert.notEqual(novelReadCacheRevision('n1'), after);
  assert.notEqual(novelReadCacheRevision('n2'), unrelated);
});

test('novel read query columns include body and indent, not select-all', () => {
  assert.ok(READ_NOVEL_COLUMNS.includes('body'));
  assert.ok(READ_NOVEL_COLUMNS.includes('author_indent_mode'));
  assert.ok(!READ_NOVEL_COLUMNS.includes('*'));
  assert.equal(READ_COMMENT_COLUMNS, 'id, novel_id, name, text, date, vote, edition_no');
});
