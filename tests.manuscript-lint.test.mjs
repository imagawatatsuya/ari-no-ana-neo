import test from 'node:test';
import assert from 'node:assert/strict';
import { changedNoteReferences, lintNotes } from './lib/manuscriptLint.ts';

test('footnotes and margin notes reject mismatched names', () => {
  for (const kind of ['^', '@']) {
    const source = '｜情報アーキテクチャ[' + kind + '摩擦設計]\n\n[' + kind + '摩擦設計]: 説明';
    const issues = lintNotes(source);
    assert.equal(issues[0].rule, 'NOTE_MATCH');
    assert.equal(issues[0].target, '情報アーキテクチャ');
    assert.equal(issues[0].name, '摩擦設計');
  }
});
test('implicit names and ruby bases match', () => {
  assert.deepEqual(lintNotes('｜夏目《なつめ》[^]\n\n[^夏目]: 説明'), []);
});
test('missing and duplicate definitions are reported', () => {
  const rules = lintNotes('｜語[^] ｜別[@]\n\n[^語]: 説明\n[^語]: 重複').map(i => i.rule);
  assert.ok(rules.includes('NOTE_MISSING'));
  assert.ok(rules.includes('NOTE_DUPLICATE'));
});
test('reference changes are detected without depending on paragraph offsets', () => {
  const before = '｜甲[^] ｜乙[@]';
  assert.equal(changedNoteReferences(before, '追記。' + before).length, 0);
  assert.equal(changedNoteReferences(before, '｜乙[^] ｜乙[@]').length, 1);
});

test('invalid ranges, empty names and broken markers survive lint parsing', () => {
  for (const kind of ['^','@']) {
    for (const body of ['['+kind+']','［｜夏目《なつめ］['+kind+']','｜語['+kind+'未完','['+kind+']: 説明'])
      assert.ok(lintNotes(body).some(issue => issue.severity === 'エラー'));
  }
  assert.equal(lintNotes('[~1]\n[~1]: 説明')[0].severity,'エラー');
  assert.equal(lintNotes('[^語]: 未使用')[0].severity,'警告');
  assert.deepEqual(lintNotes('［｜夏目《なつめ》｜漱石《そうせき》］［＠］\r\n［＠夏目漱石］：説明'), []);
});
test('changes keep counts, changed owners, merges and splits visible', () => {
  const orig = '一｜甲[^]。二｜乙[^]。\n[^甲]: A\n[^乙]: B';
  for (const edit of ['一｜乙[^]。二｜甲[^]。','一｜甲[^]。二｜甲[^]。','一｜甲[@]。二｜乙[^]。']) {
    assert.ok(changedNoteReferences(orig, edit + orig.slice(orig.indexOf('\n'))).length);
  }
  assert.ok(changedNoteReferences(orig, orig.replace('A','B').replace(/B$/, 'A')).length);
  assert.ok(changedNoteReferences('｜甲[^]｜甲[^]', '｜甲[^]｜乙[^]').length);
  assert.deepEqual(changedNoteReferences('一｜甲[^]。\n二｜乙[^]。', '二｜乙[^]。\n一｜甲[^]。'), []);
  assert.ok(changedNoteReferences('一[^1]。二[^2]。\n[^1]: A\n[^2]: B',
    '一を変更[^2]。二[^1]。\n[^1]: A\n[^2]: B').length);
});
test('100k manuscript with repeated references', () => {
  const source = '｜語[^]。'.repeat(12000).padEnd(99990,'。') + '\n[^語]: 説明';
  assert.deepEqual(lintNotes(source), []);
});
