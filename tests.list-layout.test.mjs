import test from 'node:test';
import assert from 'node:assert/strict';
import { manuscriptLists, readerBodyContent, FORMAT_HEADER } from './components/FootnoteRenderer.tsx';
import { manuscriptIssues } from './lib/manuscriptLint.ts';
import { formatReaderBody } from './shared/editorIndentation.ts';
import { fragmentText } from './lib/textFragmenter.ts';

test('Standalone chapter numbers, decimal numbers, ellipses and prose are not lists', () => {
  const body = '１．序章\n\n２．次章\n\n・・・そうか\n・・・そうだ\n1.5倍\n2.5倍\n①という記号\n\n一、二度なら\n\n※注\n\n・一行';
  assert.deepEqual(manuscriptLists(body), []);
  assert.deepEqual(manuscriptLists('　　・詩\n　　・詩'), []);
});

test('Preserve markers and source offsets, including nested levels and CRLF', () => {
  for (const pair of ['・ ・','- -','* *','+ +','9. 10.','１． ２．','1) 2)','（1） （2）','① ②','一、 二、','ア、 イ、']) {
    const [first, second] = pair.split(' ');
    const source = '序\r\n' + first + ' 項目\r\n  - 子\r\n  - 子\r\n' + second + ' 次';
    const [run] = manuscriptLists(source);
    assert.equal(run.warning, undefined);
    assert.equal(run.rows[0].children.length, 2);
    assert.equal(run.rows[1].marker, second);
    assert.equal(source.slice(run.start,run.end),source.slice(3));
  }
});

test('Malformed lists stay literal and give a non-blocking warning only in the body', () => {
  for (const body of ['1. 一\n3. 三', '・甲\n  ・乙\n ・丙', '・甲\n- 乙']) {
    assert.equal(manuscriptIssues(body)[0].severity, '警告');
    assert.ok(manuscriptLists(body)[0].warning);
    assert.equal(manuscriptIssues('｜語[^]\n\n[^語]: 説明\n' + body).length,0);
  }
});

test('Reader indentation and fragments preserve inline emphasis and the list', () => {
  const list = '・［＃太字］甲［＃太字終わり］\n・' + '乙'.repeat(220);
  const source = FORMAT_HEADER + '\n序\n' + list + '\n末';
  const body = readerBodyContent(source, formatReaderBody, 'jisage');
  assert.ok(body.includes(list));
  const pieces = fragmentText(FORMAT_HEADER + '\n' + body);
  assert.ok(pieces.some(p => p.text === list));
  assert.equal(pieces.map(p=>p.text).join(''),body);
});
