import test from 'node:test';
import assert from 'node:assert/strict';
import { annotationSummary, noteReferences } from './components/FootnoteRenderer.tsx';
import { annotate } from './components/AnnotationTools.tsx';
import { fragmentText } from './lib/textFragmenter.ts';

const name = '｜夏目《なつめ》｜漱石《そうせき》';

test('ruby after a note preserves its original range, key, marker and field', () => {
  for (const marker of ['[@]', '[^]', '［＠人名］', '［＾出典］']) {
    const tail = marker + '後。\r\n\r\n' + marker.replace(/([@^])\]/, '$1夏目漱石]') + ': 説明';
    const original = '前|夏目漱石' + tail;
    for (const [start, end, expected] of [
      [2, 6, '｜夏目漱石《》'], [2, 4, '［｜夏目《》漱石］'],
      [3, 5, '［夏｜目漱《》石］'], [4, 6, '［夏目｜漱石《》］'],
    ]) {
      const result = annotate(original, start, end, 'ルビ');
      assert.equal(result.text, '前' + expected + tail);
      assert.equal(result.start, result.text.indexOf('》'));
      assert.equal(result.end, result.start);
      const filled = result.text.replace('《》', '《よみ》');
      const ref = noteReferences(filled)[0];
      assert.equal(ref.key, noteReferences(original)[0].key);
      assert.equal(ref.label, '夏目漱石');
      assert.equal(annotationSummary(filled), annotationSummary(original));
    }
  }
  assert.equal(annotate('[｜夏目《なつめ》漱石][@]', 9, 11, 'ルビ').text, '[｜夏目《なつめ》｜漱石《》][@]');
});

test('ruby cannot overwrite readings, note markers, fields or adjacent references', () => {
  for (const [text, selection] of [
    ['｜夏目《なつめ》[@]', '夏目'], ['｜夏目《》[^]', '夏目'], ['［｜夏目《なつめ》漱石］[@]', 'なつめ'],
    ['｜夏目[@人名]', '人名'], ['｜夏目[@]｜漱石[^]', '目[@]｜漱'], ['[~昔|夏目]', '夏目'],
    ['｜夏目[@]\n\n[@夏目]: 作家', '作家'], ['｜夏目[^]', '｜夏目'],
  ]) {
    const start = text.indexOf(selection);
    assert.equal(typeof annotate(text, start, start + selection.length, 'ルビ'), 'string');
  }
});

test('annotation summaries preserve plain brackets and remove only note syntax and readings', () => {
  for (const term of ['［' + name + '］[@]', '[|夏目《なつめ》|漱石《そうせき》]［＠］', '［夏目漱石］[@]']) {
    assert.equal(annotationSummary('［文豪］の' + term + '。\r\n\r\n[@夏目漱石]: 説明').trim(), '［文豪］の夏目漱石。');
  }
  assert.equal(annotationSummary('文章[^1][^2][~3][~4|単語]'), '文章単語');
  assert.equal(annotationSummary('[夏目]と［漱石］。'), '[夏目]と［漱石］。');
});

test('fragmentation protects a grouped note even over the hard limit', () => {
  const token = '［' + name + 'の作品。' + '長い文章。'.repeat(50) + '］［＾補足］';
  const parts = fragmentText('前。' + token + '後。', { targetMin: 2, targetMax: 4, hardMax: 6 });
  assert.ok(parts.some(part => part.text === token));
});

test('toolbar preserves single ruby syntax, reuses fields and groups mixed selections', () => {
  const start = name.indexOf('｜漱石');
  assert.equal(annotate(name, start, name.length, '脚注').text, name + '[^]\n\n[^漱石]: ');
  const mixed = '文豪の' + name;
  const result = annotate(mixed + '\n\n［＠文豪の夏目漱石］：説明', 0, mixed.length, '傍注');
  assert.equal(result.text, '［' + mixed + '］[@]\n\n［＠文豪の夏目漱石］：説明');
  assert.equal(result.start, result.text.indexOf('説明'));
  assert.match(annotate(name, 1, name.length, '傍注'), /途中/);
  assert.match(annotate(name, 0, name.length - 1, '脚注'), /途中/);
  assert.match(annotate(result.text, 1, 3, '脚注'), /内側/);
});
