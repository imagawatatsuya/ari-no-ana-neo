import { test, expect } from 'playwright/test';

test('admin inserts ruby and previews without saving until requested', async ({ page }) => {
  await page.goto('/admin');
  await page.locator('input[type="password"]').fill('e2e-local-only');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.getByRole('button', { name: / を編集$/ }).first().click();
  const body = page.getByRole('textbox', { name: '本文', exact: true });
  await body.fill('夏目漱石の文章');
  await body.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(0, 4); });
  await page.getByRole('button', { name: 'ルビ', exact: true }).click();
  await expect(body).toHaveValue('｜夏目漱石《》の文章');
  await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
  await expect(page.getByRole('button', { name: /編集に戻る/ }).first()).toBeVisible();
  await page.getByRole('button', { name: /編集に戻る/ }).first().click();
  await expect(body).toHaveValue('｜夏目漱石《》の文章');
});
