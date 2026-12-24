import { test, expect } from 'playwright/test';

for (const width of [375, 1366]) {
  test.describe('照応点検 ' + width, () => {
    test.use({ viewport: { width, height: 800 } });
    test('本文と説明欄を往復して修正できる', async ({ page }) => {
      await page.goto('/post');
      const body = page.getByRole('textbox', { name: '本文', exact: true });
      await body.fill('｜情報アーキテクチャ[^摩擦設計] と ｜抑止力[@非対称性]。\n\n[^摩擦設計]: 説明A\n[@非対称性]: 説明B');
      const panel = page.getByRole('region', { name: '原稿の照応点検' });
      await expect(panel).toContainText('情報アーキテクチャ');
      await panel.getByRole('button', { name: '説明欄へ' }).click();
      await expect(body).toBeFocused();
      await panel.getByRole('button', { name: '次の指摘' }).click();
      await expect(panel).toContainText('抑止力');
      await body.fill('｜情報アーキテクチャ[^]\n\n[^情報アーキテクチャ]: 説明A');
      await expect(panel).toHaveCount(0);
    });
  });
}
