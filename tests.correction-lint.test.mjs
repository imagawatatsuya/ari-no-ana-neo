import test from 'node:test';
import assert from 'node:assert/strict';
import { correctionPreview, applyCorrections } from './lib/noteCorrection.ts';
import { publicationErrors } from './lib/manuscriptValidation.ts';
import { lintFormat } from './lib/formatLint.ts';

test('proposals preserve target notation and change both kinds together', () => {
  for (const kind of ['^', '@']) {
    for (const target of ['｜漢字《かんじ》', '［漢字］', '｜漢字']) {
      const body = target + '[' + kind + '別名]。\n[' + kind + '別名]: 説明';
      const proposal = correctionPreview(body, 0);
      assert.ok(proposal);
      assert.equal(proposal.after, target + '[' + kind + '漢字]。\n[' + kind + '漢字]: 説明');
      assert.deepEqual(publicationErrors(proposal.after), []);
    }
  }
});
test('ambiguous and colliding corrections are never offered', () => {
  for (const body of [
    '｜甲[^乙]。｜丙[^乙]。\n[^乙]: 説明',
    '｜甲[^乙]。\n[^乙]: 説明\n[^甲]: 別の説明',
    '｜甲[@乙]。\n[@乙]: A\n[@乙]: B',
  ]) assert.equal(correctionPreview(body, 0), null);
  assert.throws(() => applyCorrections('abc', [{ start: 1, end: 3, replacement: '' }, { start: 2, end: 3, replacement: '' }]));
});
test('format lint applies only to opted-in manuscripts and checks pairs and sources', () => {
  const header = '［＃ari:組版V1］\n';
  assert.deepEqual(lintFormat('［＃太字］本文'), []);
  assert.deepEqual(lintFormat(header + '［＃ari:引用］引用［＃ari:引用終わり］\n［＃ari:出典］資料［＃ari:出典終わり］'), []);
  assert.ok(lintFormat(header + '［＃太字］本文').length);
  assert.ok(lintFormat(header + '［＃ari:出典］資料［＃ari:出典終わり］').length);
  assert.ok(lintFormat(header + '［＃太字］［＃傍点］文［＃太字終わり］').length);
});
