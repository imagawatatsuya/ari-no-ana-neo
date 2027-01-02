import { test, expect } from 'playwright/test';
import { readFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';

test('学術論文PDFは押下時だけ生成し、脚注と傍注を含む', async ({ page }, testInfo) => {
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto('/post');
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('日本語注釈の研究');
  await page.getByRole('textbox', { name: '本文', exact: true }).fill([
    '［＃ari:組版V1］',
    '｜本文[^a]に｜補足[@b]を付ける。',
    '［＃太字］強調する文章［＃太字終わり］を確認する。',
    '[^a]: 脚注の説明。',
    '[@b]: 傍注の説明。',
  ].join('\n'));
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  const button = page.getByRole('button', { name: '印刷向けPDFをダウンロード' });
  await expect(button).toBeVisible();
  expect(requests.filter(url => /journalPdf-|journal-serif(?:-medium)?\.woff/u.test(url))).toEqual([]);
  const downloadPromise = page.waitForEvent('download');
  await button.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('日本語注釈の研究.pdf');
  const path = testInfo.outputPath('journal.pdf');
  await download.saveAs(path);
  const bytes = await readFile(path);
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeLessThan(500_000);
  const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false, isEvalSupported: false }).promise;
  try {
    const first = await pdf.getPage(1);
    const content = await first.getTextContent();
    const text = content.items.map(item => 'str' in item ? item.str : '').join('');
    expect(text).toContain('脚注の説明。');
    expect(text).toContain('傍注の説明。');
    const viewport = first.getViewport({ scale: 1 });
    const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
    const context = canvas.getContext('2d');
    await first.render({ canvas: canvas as unknown as HTMLCanvasElement,
      canvasContext: context as unknown as CanvasRenderingContext2D, viewport }).promise;
    const pixels = context.getImageData(54, 75, 320, 150).data;
    let dark = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 160 && pixels[i + 1] < 160 && pixels[i + 2] < 160) dark++;
    expect(dark).toBeGreaterThan(500);
  } finally {
    await pdf.destroy();
  }
  await expect(page.getByRole('status').filter({ hasText: 'ダウンロードを開始しました' })).toBeVisible();
  expect(requests.some(url => url.includes('/fonts/journal-serif.woff'))).toBeTruthy();
  expect(requests.some(url => url.includes('/fonts/journal-serif-medium.woff'))).toBeTruthy();
  expect(requests.filter(url => /supabase|54329/u.test(url))).toEqual([]);
});
