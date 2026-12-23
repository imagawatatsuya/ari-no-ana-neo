import { test, expect } from 'playwright/test';

for (const width of [1366, 375]) {
  test('投稿の校正操作が長文でも手元に残る ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await page.goto('/post');
    await page.locator('.form-table input[type=text]').first().fill('校正の確認');
    const body = page.getByRole('textbox', { name: '本文', exact: true });
    await body.fill('本文の確認。\n\n'.repeat(250) + '末尾の文章。');
    const preview = page.getByRole('tab', { name: 'プレビュー' });
    await preview.click();
    await page.locator('.article-paragraphs p').last().scrollIntoViewIfNeeded();
    const toolbar = page.locator('.post-form-toolbar');
    await expect(toolbar).toBeInViewport();
    await expect(toolbar.getByRole('button', { name: '投稿する' })).toBeInViewport();
    await toolbar.getByRole('tab', { name: '入力' }).click();
    await expect(body).toBeFocused();
    await expect(body).toHaveValue(/末尾の文章。$/);
  });
}
