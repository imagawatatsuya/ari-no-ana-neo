import { test, expect } from 'playwright/test';

test('PC 脚注をホバーし、説明へ移動しても読み続けられる', async ({ page }) => {
  await page.goto('/post');
  await page.getByRole('textbox', { name: '本文', exact: true }).fill('｜注[^]です。\n\n[^注]: 脚注の説明です。');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  const ref = page.locator('.footnote-ref-link');
  await ref.hover();
  const tip = page.locator('.footnote-tooltip');
  await expect(tip).toBeVisible();
  await tip.hover();
  await expect(tip).toContainText('脚注の説明です。');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
});

test('書式を付けた原稿を表示し、校正位置に戻れる', async ({ page }) => {
  await page.goto('/post');
  const area = page.getByRole('textbox', { name: '本文', exact: true });
  const source = '［＃ari:組版V1］\n［＃大見出し］第一章［＃大見出し終わり］\n\n［＃ari:引用］\n［＃傍点］重要［＃傍点終わり］な文章。\n［＃ari:引用終わり］';
  await area.fill(source);
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(page.locator('.manuscript-heading')).toHaveText('第一章');
  await expect(page.locator('.manuscript-引用')).toContainText('重要な文章。');
  await page.locator('.manuscript-傍点').dblclick();
  await expect(area).toBeFocused();
  expect(await area.evaluate((box: HTMLTextAreaElement) => {
    const start = box.value.indexOf('重要');
    return box.selectionStart >= start && box.selectionStart < start + 2;
  })).toBe(true);
});

for (const margins of [false, true]) test('長い見出しと注記を版面に収める 傍注 ' + margins, async ({page}) => {
  await page.goto('/post');
  const heading = '第2部　歴史的な先例は何を教えているか';
  const token = 'A1234'.repeat(16);
  const body = [
    '［＃ari:組版V1］', '［＃大見出し］' + heading + '［＃大見出し終わり］',
    '［＃中見出し］' + token + '［＃中見出し終わり］',
    'https://example.org/' + token, token + '｜資料《しりょう》[^]。' + (margins ? '｜余白[@]。' : ''),
    '', '[^資料]: 参考資料。', ...(margins ? ['[@余白]: 注釈。'] : [])
  ].join('\n');
  await page.getByRole('textbox', {name:'本文',exact:true}).fill(body);
  await page.getByRole('tab', {name:'プレビュー'}).click();
  const table = page.locator('.article-table');
  await expect(table.locator('.manuscript-heading')).toHaveText([heading, token]);
  await expect(table.locator('ruby rt')).toHaveText('しりょう');
  await expect(table.locator('.margin-anchor')).toHaveCount(margins ? 1 : 0);
  for (const width of [320,375,390,430,667,1366]) {
    await page.setViewportSize({width,height:width===667 ? 375 : 667});
    await expect.poll(()=>table.evaluate(async t=>{
      await document.fonts.ready;
      // WebKit includes hanging punctuation advances in table.scrollWidth.
      // Check actual text fragments against the table, including the cell gutters.
      const box = t.getBoundingClientRect();
      const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let overflow = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        // A hanging stop may extend into the outer gutter, never beyond the viewport.
        const stop = /^[。、]$/.test(node.textContent ?? '');
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width) overflow = Math.max(overflow, box.left - rect.left, rect.right - (stop ? innerWidth : box.right));
        }
      }
      return Math.max(document.documentElement.scrollWidth - innerWidth,
        box.width - t.parentElement!.clientWidth, overflow);
    }),{message:'width '+width}).toBeLessThanOrEqual(1);
  }
});
