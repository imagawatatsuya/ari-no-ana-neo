import { test, expect } from 'playwright/test';

test('本文の近くから再プレビューして同じ文字に戻る', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('/admin');
  await page.locator('input[type=password]').fill('e2e-local-only');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.getByRole('button', { name: / を編集$/ }).first().click();
  const body = page.getByRole('textbox', { name: '本文', exact: true });
  await body.fill('冒頭。\n\n' + '長い本文。\n\n'.repeat(200) + '校正箇所です。');
  await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
  const last = page.locator('.article-paragraphs p').last();
  await last.dblclick();
  await expect(body).toBeFocused();
  await body.press('X');
  const nearby = page.getByRole('button', { name: '本文の近くからプレビュー' });
  await expect(nearby).toBeVisible();
  await nearby.click();
  await expect(last).toContainText('X');
  await expect.poll(async () => {
    const r = await last.boundingBox();
    return !!r && r.y >= 0 && r.y < 768;
  }).toBe(true);
});

test('同じ傍注の二つ目へ復帰する', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto('/admin');
  await page.locator('input[type=password]').fill('e2e-local-only');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.getByRole('button', { name: / を編集$/ }).first().click();
  const body = page.getByRole('textbox', { name: '本文', exact: true });
  await body.fill('｜雲[@]。\n\n' + '本文。\n\n'.repeat(200) + '｜雲[@]。\n\n[@雲]: 説明。');
  const preview = page.locator('.admin-edit-buttons').getByRole('button', { name: 'プレビュー', exact: true });
  await preview.click();
  await page.locator('.margin-anchor').last().dblclick();
  await expect(body).toBeFocused();
  await body.press('X');
  await page.getByRole('button', { name: '本文の近くからプレビュー' }).click();
  const second = page.locator('.margin-rail aside').last();
  await expect.poll(async () => {
    const r = await second.boundingBox();
    return !!r && r.y >= 0 && r.y < 1080;
  }).toBe(true);
});
