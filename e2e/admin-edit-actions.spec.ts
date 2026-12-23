import { test, expect } from 'playwright/test';

for (const width of [1440, 1280, 390, 320]) {
  test('edit actions remain reachable while scrolling at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/admin');
    await page.locator('input[type="password"]').fill('e2e-local-only');
    await page.getByRole('button', { name: 'ログイン' }).click();
    if (width <= 760) {
      await page.getByRole('button', { name: / の操作$/ }).first().click();
      await page.getByRole('button', { name: '編集', exact: true }).click();
    } else {
      await page.getByRole('button', { name: / を編集$/ }).first().click();
    }
    const actions = page.locator('.admin-edit-actions');
    const save = page.getByRole('button', { name: '保存', exact: true });
    const cancel = page.getByRole('button', { name: 'キャンセル', exact: true });
    await expect(save).toBeVisible();
    await page.evaluate(() => {
      const anchor = document.querySelector('.admin-edit-actions')!;
      window.scrollBy(0, anchor.getBoundingClientRect().bottom + 160);
    });
    await expect(actions.locator('.admin-edit-buttons')).toBeInViewport();
    for (const button of [save, cancel]) {
      const rect = await button.boundingBox();
      expect(rect).not.toBeNull();
      expect(rect!.y).toBeGreaterThanOrEqual(0);
      expect(rect!.y + rect!.height).toBeLessThanOrEqual(800);
    }
    const first = await cancel.boundingBox();
    await page.evaluate(() => window.scrollBy(0, 100));
    await expect.poll(async () => (await cancel.boundingBox())?.y).toBe(first!.y);
    await page.evaluate(() => {
      const anchor = document.querySelector('.admin-edit-actions')!;
      window.scrollBy(0, anchor.getBoundingClientRect().top - 120);
    });
    await expect(actions).not.toHaveClass(/is-floating/);
    await page.evaluate(() => {
      const anchor = document.querySelector('.admin-edit-actions')!;
      window.scrollBy(0, anchor.getBoundingClientRect().bottom + 160);
    });
    await expect(actions.locator('.admin-edit-buttons')).toBeInViewport();
    await cancel.click();
    await expect(actions).toHaveCount(0);
    await expect(page.getByText('編集をキャンセルしました')).toBeVisible();
  });
}

test('save works from the floating actions', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto('/admin');
  await page.locator('input[type="password"]').fill('e2e-local-only');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await page.getByRole('button', { name: / を編集$/ }).first().click();
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('追従操作の保存');
  await page.evaluate(() => {
    const anchor = document.querySelector('.admin-edit-actions')!;
    window.scrollBy(0, anchor.getBoundingClientRect().bottom + 160);
  });
  await expect(page.locator('.admin-edit-buttons')).toBeInViewport();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByRole('status')).toContainText('保存しました');
  await expect(page.getByRole('button', { name: '追従操作の保存 を編集' })).toBeFocused();
});
