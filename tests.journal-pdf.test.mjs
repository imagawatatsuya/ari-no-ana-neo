import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';
import { createJournalPdf, journalParagraphs } from './shared/journalPdf.ts';

const font = await readFile(new URL('./public/fonts/journal-serif.woff', import.meta.url));
const mediumFont = await readFile(new URL('./public/fonts/journal-serif-medium.woff', import.meta.url));
const fixture = {
  title: '日本語注釈の研究',
  author: '試験 太郎',
  description: '架空の論考',
  body: [
    '［＃ari:組版V1］',
    '［＃大見出し］はじめに［＃大見出し終わり］',
    '｜学術《がくじゅつ》という語に｜脚注[^a]と｜傍注[@b]を付ける。',
    '二度目の参照[^a]も残す。',
    '[^a]: 脚注の説明を確認する。',
    '[@b]: 傍注の説明を確認する。',
  ].join('\n'),
};

async function readPdf(bytes) {
  const task = getDocument({ data: bytes, useSystemFonts: false, isEvalSupported: false });
  const pdf = await task.promise;
  try {
    const pages = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      const content = await page.getTextContent();
      pages.push(content.items.filter(item => 'str' in item));
    }
    return pages;
  } finally {
    await pdf.destroy();
  }
}
const plain = items => items.map(item => item.str).join('').replace(/\s/gu, '');

test('reader annotation syntax is projected without exposing definitions or losing ruby', () => {
  const paragraphs = journalParagraphs(fixture);
  const body = paragraphs.map(p => p.text).join('\n');
  assert.match(body, /学術（がくじゅつ）/u);
  assert.match(body, /脚注\[1\]/u);
  assert.match(body, /傍注\[傍1\]/u);
  assert.doesNotMatch(body, /\[\^a\]|\[@b\]|ari:組版/u);
  const refs = paragraphs.flatMap(p => p.refs.map(r => r.note));
  assert.deepEqual(refs.map(n => n.kind), ['foot', 'side', 'foot']);
  assert.equal(refs[0].id, refs[2].id);
  assert.equal(paragraphs.find(p => p.text === 'はじめに')?.kind, 'heading');
});

test('PDF embeds Japanese and places notes below and beside the body', async () => {
  const pages = await readPdf(await createJournalPdf(fixture, font));
  assert.equal(pages.length, 1);
  const text = plain(pages[0]);
  for (const value of ['日本語注釈の研究', '学術（がくじゅつ）', '脚注の説明を確認する。', '傍注の説明を確認する。']) {
    assert.ok(text.includes(value), value);
  }
  const foot = pages[0].find(item => item.str.includes('脚注の説明'));
  const side = pages[0].find(item => item.str.includes('傍注の説明'));
  assert.ok(foot && foot.transform[5] < 130, 'footnote is near the page bottom');
  assert.ok(side && side.transform[4] > 400, 'sidenote is in the outer column');
});

test('Japanese glyphs actually paint in the body and notes', async () => {
  const bytes = await createJournalPdf(fixture, font);
  const task = getDocument({ data: bytes, useSystemFonts: false, isEvalSupported: false });
  const pdf = await task.promise;
  try {
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    await page.render({ canvas, canvasContext: context, viewport }).promise;
    const ink = (x, y, width, height) => {
      const data = context.getImageData(x, y, width, height).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] < 160 && data[i + 1] < 160 && data[i + 2] < 160) count++;
      return count;
    };
    assert.ok(ink(54, 75, 320, 150) > 500, 'body glyphs are visible');
    assert.ok(ink(420, 75, 125, 150) > 40, 'sidenote glyphs are visible: ' + ink(420, 75, 125, 150));
    assert.ok(ink(54, 700, 320, 80) > 100, 'footnote glyphs are visible');
  } finally {
    await pdf.destroy();
  }
});

test('long body and notes continue across pages without losing text', async () => {
  const foot = '甲乙丙丁戊'.repeat(500);
  const side = '子丑寅卯辰'.repeat(400);
  const body = [
    '｜本文[^a]と｜補足[@b]を読む。',
    ...Array.from({ length: 90 }, (_, i) => '段落' + i + '。本文の改ページを検査する。'),
    '[^a]: ' + foot,
    '[@b]: ' + side,
  ].join('\n');
  const pages = await readPdf(await createJournalPdf({ title: '長文試験', body }, font));
  assert.ok(pages.length > 2);
  const all = pages.map(plain).join('');
  assert.equal((all.match(/[甲乙丙丁戊]/gu) ?? []).join(''), foot);
  assert.equal((all.match(/[子丑寅卯辰]/gu) ?? []).join(''), side);
  assert.ok(all.includes('段落89。本文の改ページを検査する。'));
  assert.ok(all.includes('（続き）'));
});

test('unresolved markup remains visible and unsupported glyphs fail before download', async () => {
  const paragraphs = journalParagraphs({ title: '', body: '未解決｜語[^missing]を残す。' });
  assert.ok(paragraphs.some(p => p.text.includes('｜語[^missing]')));
  await assert.rejects(createJournalPdf({ title: '試験', body: '絵文字 🧑‍🚀' }, font), /書体にない文字/u);
});

test('a new footnote starts on its reference page even while another note continues', async () => {
  const body = [
    '｜先の語[^a]を読む。',
    '｜後の語[^b]も読む。',
    '[^a]: ' + '長い脚注の説明。'.repeat(400),
    '[^b]: 二番目の脚注の説明。',
  ].join('\n');
  const pages = await readPdf(await createJournalPdf({ title: '注の配置', body }, font));
  const referencePage = pages.find(items => plain(items).includes('後の語[2]'));
  assert.ok(referencePage);
  assert.ok(plain(referencePage).includes('二番目の脚注の説明。'));
});

test('a repeated reference during a long continuation does not restart the note', async () => {
  const note = '甲乙丙丁戊'.repeat(500);
  const body = ['｜最初の語[^a]。', '本文を確認する。'.repeat(230), '｜再度の語[^a]。', '[^a]: ' + note].join('\n');
  const pages = await readPdf(await createJournalPdf({ title: '再参照の試験', body }, font));
  const all = pages.map(plain).join('');
  const printed = (all.match(/[甲乙丙丁戊]/gu) ?? []).join('');
  assert.equal(printed.length, note.length);
  assert.ok(printed === note, 'note text is in source order');
});

test('print profiles use the requested sizes for body and both notes', async () => {
  for (const [profile, bodySize, noteSize] of [['current', 11, 8.5], ['standard', 12.5, 11], ['readable', 14, 12]]) {
    const pages = await readPdf(await createJournalPdf(fixture, font, { profile, mediumFont }));
    const items = pages.flat();
    for (const [phrase, size] of [['という語に', bodySize], ['脚注の説明', noteSize], ['傍注の説明', noteSize]]) {
      const item = items.find(x => x.str.includes(phrase));
      assert.ok(item, profile + ': ' + phrase);
      assert.ok(Math.abs(item.transform[3] - size) < 0.05, profile + ': ' + phrase);
    }
  }
});

test('medium emphasis remains selectable and uses a separate embedded font', async () => {
  const body = '［＃ari:組版V1］\n通常の文章。［＃太字］強調する文章［＃太字終わり］。';
  const items = (await readPdf(await createJournalPdf({ title: '強調', body }, font, { mediumFont }))).flat();
  const regular = items.find(x => x.str.includes('通常の文章'));
  const bold = items.find(x => x.str.includes('強調する文章'));
  assert.ok(regular && bold);
  assert.notEqual(regular.fontName, bold.fontName);
  await assert.rejects(createJournalPdf({ title: '強調', body }, font), /強調書体が必要/u);
});

test('Japanese closing punctuation stays with the preceding text at line breaks', async () => {
  const body = '［＃ari:組版V1］\n' + '「文章の確認」、句読点。括弧（補足）を含む本文。'.repeat(25);
  for (const profile of ['standard', 'readable']) {
    const pages = await readPdf(await createJournalPdf({ title: '', body }, font, { profile }));
    const lines = pages.flat().filter(item => item.transform[4] < 100 && item.transform[5] > 60 && item.transform[5] < 780);
    assert.ok(lines.length > 5);
    for (const line of lines) assert.doesNotMatch(line.str.trimStart(), /^[、。）」』】]/u);
  }
});
