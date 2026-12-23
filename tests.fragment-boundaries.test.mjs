import test from 'node:test';
import assert from 'node:assert/strict';
import { fragmentText } from './lib/textFragmenter.ts';
import { FORMAT_HEADER, formatOpening, formatClosing, annotationSummary } from './components/FootnoteRenderer.tsx';
import { findBookmarkFragment } from './lib/fragmentBookmark.ts';

const block = (kind, value) => formatOpening(kind) + value + formatClosing(kind);
const parts = s => fragmentText(s).filter(p => p.type === 'fragment');
const header = FORMAT_HEADER + '\n';

test('quotation and its immediately following attribution stay together', () => {
  const quote = block('ari:引用', '雨の日の記録。');
  const source = block('ari:出典', '町だより六月号');
  const fragments = parts(header + '前の文章。'.repeat(35) + '\n' + quote + '\n' + source + '\n後の文章。');
  const containing = fragments.find(p => p.text.includes(quote));
  assert.ok(containing.text.includes(source));
  assert.ok(!fragments.some(p => p.text === source));
});

test('inline emphasis stays within its sentence and long emphasis remains formatted', () => {
  const short = block('傍点', '未記録');
  const fragments = parts(header + '「それは' + short + 'にしよう」');
  assert.equal(fragments.length, 1);
  const long = parts(header + block('太字', '長い文章。'.repeat(100)));
  assert.ok(long.length > 2);
  assert.ok(long.every(p => p.text.startsWith(formatOpening('太字')) && p.text.endsWith(formatClosing('太字'))));
  assert.equal(long.map(p => annotationSummary(header + p.text)).join(''), '長い文章。'.repeat(100));
});

test('long quotations retain their attribution on the final part', () => {
  const source = block('ari:出典', '町だより');
  const result = parts(header + block('ari:引用', '\n' + '長い引用。'.repeat(100) + '\n') + '\n' + source);
  assert.ok(result.length > 2);
  assert.ok(result.every(p => p.text.includes(formatOpening('ari:引用')) && p.text.includes(formatClosing('ari:引用'))));
  assert.ok(result.at(-1).text.includes(source));
  assert.ok(result.slice(0, -1).every(p => !p.text.includes(source)));
});

test('protected reading units and grapheme clusters survive varied boundaries', () => {
  const tokens = ['｜夏目《なつめ》[^]', '［｜夏目《なつめ》｜漱石《そうせき》］［＾補足］',
    '2026年12月22日', '123,456円', '「短い会話」', 'family', '👨‍👩‍👧‍👦', 'か\u3099', 'https://example.com/test'];
  for (let n = 1; n < 75; n++) for (const token of tokens) {
    const source = 'あ'.repeat(n) + token + 'い'.repeat(70) + '。';
    const result = fragmentText(source, { targetMin: 8, targetMax: 15, hardMax: 20 })
      .filter(p => p.type === 'fragment');
    assert.equal(result.map(p => p.text).join(''), source);
    assert.ok(result.some(p => p.text.includes(token)), token);
    assert.ok(result.slice(1).every(p => !/^[、。，．？！」』）\p{Mark}]/u.test(p.text)));
  }
});

test('independent source blocks do not attach across paragraph text', () => {
  const quote = block('ari:引用', '引用。');
  const source = block('ari:出典', '別の出典。');
  const result = parts(header + quote + '\n説明。\n' + source);
  assert.ok(!result.some(p => p.text.includes(quote) && p.text.includes(source)));
});

test('bookmark resolution handles boundaries and rejects repeated passages', () => {
  const fragments = (...texts) => texts.map(text => ({ type: 'fragment', text, charCount: text.length }));
  assert.equal(findBookmarkFragment(fragments('前半の', '続き。'), '前半の続き'), 1);
  assert.equal(findBookmarkFragment(fragments('同じ', '文章。別の同じ文章。'), '同じ文章'), null);
  assert.equal(findBookmarkFragment(fragments('｜夏目《なつめ》[^]', '後の文章。'), '夏目後の文章'), 1);
  assert.equal(findBookmarkFragment(fragments('本文。'), '更新前の文章'), null);
});
