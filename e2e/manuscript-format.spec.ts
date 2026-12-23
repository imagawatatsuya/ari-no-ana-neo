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
