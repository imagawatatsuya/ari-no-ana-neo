import { test, expect } from 'playwright/test';

for (const width of [1366, 375]) {
  test('注釈の番号と説明から校正して戻る ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await page.goto('/admin');
    await page.locator('input[type=password]').fill('e2e-local-only');
    await page.getByRole('button', { name: 'ログイン' }).click();
    if (width < 760) {
      await page.getByRole('button', { name: / の操作$/ }).first().click();
      await page.getByRole('button', { name: '編集', exact: true }).click();
    } else await page.getByRole('button', { name: / を編集$/ }).first().click();
    const body = page.getByRole('textbox', { name: '本文', exact: true });
    const manuscript = '｜雲[@]と｜水[^]。\n\n' + '本文。\n\n'.repeat(120) + '[@雲]: 傍注の説明です。\n[^水]: 脚注の説明です。';
    await body.fill(manuscript);
    const preview = page.getByRole('button', { name: 'プレビュー', exact: true });
    await preview.click();
    await page.locator('.footnote-ref-link').dblclick();
    await expect(body).toBeFocused();
    expect(await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBeGreaterThan(manuscript.indexOf('[^水]'));
    await body.press('X');
    await preview.click();
    await expect(page.locator('.footnote-list')).toContainText('X');
    await page.locator('.footnote-list .note-edit-control').first().click();
    await expect(body).toBeFocused();
    expect(await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBeGreaterThan(manuscript.indexOf('[^水]:'));
    await body.press('L');
    await preview.click();
    await expect(page.locator('.footnote-list')).toContainText('L');
    const margin = page.locator('.margin-rail .note-text');
    const hasMarginRail = await margin.isVisible();
    if (!hasMarginRail) {
      await page.locator('.margin-anchor').click();
      await page.locator('.margin-layer .note-text').dblclick();
    } else await margin.dblclick();
    await expect(body).toBeFocused();
    const pos = await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
    expect(pos).toBeGreaterThan(manuscript.indexOf('[@雲]:'));
    await body.press('Y');
    await preview.click();
    await expect(page.locator('.margin-rail')).toContainText('Y');
    if (!hasMarginRail) {
      const panel = page.locator('.margin-layer');
      await expect(panel).toBeVisible();
      await expect(panel.locator('.note-text')).toContainText('Y');
      await panel.locator('.margin-close').click();
    }
    if (!hasMarginRail) {
      await page.locator('.margin-anchor').click();
      await page.locator('.margin-layer .note-edit-control').click();
    } else await page.locator('.margin-rail .note-edit-control').first().click();
    await expect(body).toBeFocused();
    expect(await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBeGreaterThan(manuscript.indexOf('[@雲]:'));
  });
}
