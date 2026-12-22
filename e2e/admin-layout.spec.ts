import { test, expect } from 'playwright/test';

for (const width of [1280, 390, 320]) {
  test('admin workspace at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/admin');
    await page.locator('input[type="password"]').fill('e2e-local-only');
    await page.getByRole('button', { name: 'ログイン' }).click();
    await expect(page.getByRole('heading', { name: '作品管理' })).toBeVisible();
    await page.getByPlaceholder('作品名・投稿者を検索').fill('存在しない作品');
    await expect(page.getByText('該当する作品がありません。')).toBeVisible();
    await page.getByPlaceholder('作品名・投稿者を検索').fill('');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    await page.screenshot({ path: 'test-results/admin-' + width + '.png' });
    await page.locator('.admin-actions button[aria-expanded]').first().click();
    await expect(page.getByRole('button', { name: '削除', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '削除', exact: true })).toHaveCount(0);
  });
}
