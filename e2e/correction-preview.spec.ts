import { test, expect } from 'playwright/test';

for (const width of [375, 1366]) {
  test('校正候補を確認し取り消す ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/post');
    const body = page.getByRole('textbox', { name: '本文', exact: true });
    const original = '｜情報アーキテクチャ[^摩擦設計]。\n[^摩擦設計]: 説明';
    await body.fill(original);
    const panel = page.getByRole('region', { name: '原稿の照応点検' });
    await panel.getByRole('button', { name: '校正候補を確認' }).click();
    await expect(panel.locator('del')).toHaveCount(2);
    await panel.getByRole('button', { name: '編集中の原稿に適用' }).click();
    await expect(body).toHaveValue('｜情報アーキテクチャ[^情報アーキテクチャ]。\n[^情報アーキテクチャ]: 説明');
    await page.getByRole('button', { name: '直前の校正を取り消す' }).click();
    await expect(body).toHaveValue(original);
  });
}
