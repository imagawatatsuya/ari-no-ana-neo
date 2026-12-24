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
