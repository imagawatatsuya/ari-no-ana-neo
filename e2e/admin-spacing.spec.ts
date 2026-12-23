import { test, expect } from 'playwright/test';

test('admin preview and reader preserve blank line counts', async ({ page }) => {
  await page.goto('/admin');
  await page.locator('input[type="password"]').fill('e2e-local-only');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.getByRole('button', { name: / を編集$/ }).first().click();
  await expect(page.getByRole('button', { name: 'キャンセル' })).toBeVisible();
  await page.getByRole('textbox', { name: '本文', exact: true }).fill('甲\n乙\n\n丙\n\n\n丁');
  await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
  const paragraphs = page.locator('.article-paragraphs p');
  await expect(paragraphs).toHaveCount(3);
  const gaps = await paragraphs.evaluateAll(ps => ps.map(p => parseFloat(getComputedStyle(p).marginTop)));
  expect(gaps[1]).toBeGreaterThan(20);
  expect(gaps[2]).toBeCloseTo(gaps[1] * 2, 0);
  await page.getByRole('button', { name: /編集に戻る/ }).first().click();
  await expect(page.getByRole('textbox', { name: '本文', exact: true })).toHaveValue('甲\n乙\n\n丙\n\n\n丁');
});
