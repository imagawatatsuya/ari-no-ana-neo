import { test, expect } from 'playwright/test';

for (const width of [1366, 375]) {
  test('proofreading returns to the edited passage at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 768 });
    await page.goto('/admin');
    await page.locator('input[type=password]').fill('e2e-local-only');
    await page.getByRole('button', { name: 'ログイン' }).click();
    if (width < 760) {
      await page.getByRole('button', { name: / の操作$/ }).first().click();
      await page.getByRole('button', { name: '編集', exact: true }).click();
    } else await page.getByRole('button', { name: / を編集$/ }).first().click();
    const body = page.getByRole('textbox', { name: '本文', exact: true });
    const manuscript = '｜言葉[@]を読む。\n\n' + '同じ段落。\n\n'.repeat(300) + '最後の文章です。\n\n[@言葉]: 説明。';
    await body.fill(manuscript);
    await page.getByRole('button', { name: 'プレビュー', exact: true }).click();
    const last = page.locator('.article-paragraphs p').last();
    await last.dblclick();
    await expect(body).toBeFocused();
    const pos = await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart);
    expect(pos).toBeGreaterThan(manuscript.indexOf('最後'));
    await body.press('X');
    const toggle = page.locator('.admin-edit-buttons').getByRole('button', { name: 'プレビュー', exact: true });
    const before = await toggle.boundingBox();
    await toggle.click();
    const after = await page.locator('.admin-edit-buttons').getByRole('button', { name: /編集に戻る/ }).boundingBox();
    expect(after!.x).toBe(before!.x);
    await expect.poll(async () => {
      const y = (await last.boundingBox())?.y ?? -1;
      return y > 120 && y < 650;
    }).toBe(true);
    await page.locator('.admin-edit-buttons').getByRole('button', { name: /編集に戻る/ }).click();
    await expect(body).toBeFocused();
    expect(await body.evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(pos + 1);
  });
}
