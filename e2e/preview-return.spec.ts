import { test, expect } from 'playwright/test';

for (const width of [1366, 1920, 390]) {
  test('preview returns to the selected manuscript position at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin');
    await page.locator('input[type="password"]').fill('e2e-local-only');
    await page.getByRole('button', { name: 'ログイン' }).click();
    if (width <= 760) {
      await page.getByRole('button', { name: / の操作$/ }).first().click();
      await page.getByRole('button', { name: '編集', exact: true }).click();
    } else await page.getByRole('button', { name: / を編集$/ }).first().click();
    const body = page.getByRole('textbox', { name: '本文', exact: true });
    const manuscript = '最初の段落。\n\n'.repeat(400) + '最後の文章です。';
    await body.fill(manuscript);
    await body.evaluate((el: HTMLTextAreaElement) => { el.focus(); el.setSelectionRange(12, 16); });
    await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
    const footer = page.locator('.preview-return-footer');
    await footer.scrollIntoViewIfNeeded();
    await footer.click();
    await expect(body).toBeFocused();
    await expect(body).toHaveValue(manuscript);
    expect(await body.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([12, 16]);
    await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
    await page.locator('.article-paragraphs p').last().dblclick();
    await expect(body).toBeFocused();
    expect(await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBeGreaterThan(manuscript.length - 12);
    await expect(body).toHaveValue(manuscript);
  });
}
