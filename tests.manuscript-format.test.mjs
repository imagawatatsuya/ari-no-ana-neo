import test from 'node:test';
import assert from 'node:assert/strict';
import { FORMAT_HEADER, formatSpans, formatHiddenRanges, formatHeaderLength } from './components/FootnoteRenderer.tsx';
import { previewOffsets, annotationSummary } from './components/FootnoteRenderer.tsx';
import { applyFormat, removeFormat } from './components/AnnotationTools.tsx';
import { fragmentText } from './lib/textFragmenter.ts';

test('legacy text is literal, including exact markers', () => {
  const text = '本文［＃傍点］文字［＃傍点終わり］';
  assert.equal(formatHeaderLength(text), 0);
  assert.deepEqual(formatSpans(text), []);
  assert.equal(annotationSummary(text), text);
  assert.equal(previewOffsets(text, text)[0], 0);
});
test('format nesting, ruby, notes and source offsets survive', () => {
  const text = FORMAT_HEADER + '\n［＃大見出し］第一章［＃大見出し終わり］\n\n［＃傍点］｜漢字《かんじ》［＃傍点終わり］と｜注[^]。\n\n[^注]: 説明';
  assert.equal(formatSpans(text).length, 2);
  assert.equal(annotationSummary(text).trim(), '第一章\n\n漢字と注。');
  const offsets = previewOffsets(text, '第一章漢字と注。');
  assert.ok(offsets);
  assert.equal(text[offsets[3]], '漢');
  assert.equal(text[offsets[6]], '注');
  assert.ok(formatHiddenRanges(text).length >= 5);
});
test('unclosed markers remain literal and blocks remain intact in fragments', () => {
  const broken = FORMAT_HEADER + '\n［＃太字］本文';
  assert.deepEqual(formatSpans(broken), []);
  assert.ok(annotationSummary(broken).includes('［＃太字］'));
  const block = '［＃ari:引用］\n一行目\n\n二行目\n［＃ari:引用終わり］';
  assert.ok(fragmentText(FORMAT_HEADER + '\n前\n\n' + block + '\n\n後')
    .some(x => x.type === 'fragment' && x.text.includes(block)));
});
test('editor applies and removes format without changing original text', () => {
  const result = applyFormat('本文の重要部分', 3, 5, '傍点');
  assert.equal(typeof result, 'object');
  const undone = removeFormat(result.text, result.start, result.end);
  assert.equal(undone.text, FORMAT_HEADER + '\n本文の重要部分');
  assert.equal(typeof applyFormat('本文', 0, 0, '太字'), 'string');
  const nested = FORMAT_HEADER + '\n［＃太字］甲乙［＃太字終わり］丙';
  assert.equal(typeof applyFormat(nested, nested.indexOf('乙'), nested.indexOf('丙') + 1, '傍点'), 'string');
  const note = '｜漢字[^]の説明\n\n[^漢字]: 注';
  assert.equal(typeof applyFormat(note, 1, 2, '太字'), 'string');
});

test('maps ruby references and the following prose without skipping a character', () => {
  for (const ref of ['｜仮説《かせつ》[^]', '｜仮説《かせつ》[@]', '［｜仮説《かせつ》］[@]', '[~id|仮説]']) {
    const source = 'この' + ref + 'を検証する。';
    const offsets = previewOffsets(source, 'この仮説を検証する。');
    assert.ok(offsets);
    assert.equal(offsets[2], source.indexOf('仮'));
    assert.equal(offsets[3], source.indexOf('説'));
    assert.equal(offsets[4], source.indexOf('を'));
  }
});
