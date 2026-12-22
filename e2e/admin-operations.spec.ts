import { test, expect } from 'playwright/test';

async function openAdmin(page: import('playwright/test').Page) {
  await page.addInitScript(() => {
    const novels = Array.from({ length: 202 }, (_, i) => ({
      id: String(i + 1), title: '作品 ' + (i + 1), author: '作者', body: '本文',
      date: '2026-01-01T00:00:00Z', viewCount: 0, commentCount: 0, voteCount: 0, voteSum: 0,
    }));
    if (!localStorage.getItem('bunsho_novels_v2')) localStorage.setItem('bunsho_novels_v2', JSON.stringify(novels));
  });
  await page.goto('/admin');
  await page.locator('input[type="password"]').fill('e2e-local-only');
  await page.getByRole('button', { name: 'ログイン' }).click();
  await expect(page.getByRole('heading', { name: '作品管理' })).toBeVisible();
}

for (const width of [1280, 390, 320]) {
  test('admin operation cost at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openAdmin(page);
    await expect(page.locator('.admin-table tbody tr')).toHaveCount(25);
    await expect(page.getByText('1〜25 / 202 件')).toBeVisible();
    await expect(page.getByRole('button', { name: '全て (202)' })).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: '次へ' }).click();
    await expect(page.getByRole('heading', { name: '作品管理' })).toBeFocused();
    await expect(page.getByText('26〜50 / 202 件')).toBeVisible();
    await page.getByRole('button', { name: '作品 26 の操作' }).click();
    await expect(page.locator('.admin-menu button:visible').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '作品 26 の操作' })).toBeFocused();
    await page.getByRole('button', { name: '作品 26 の操作' }).click();
    if (width <= 760) await page.getByRole('button', { name: '編集', exact: true }).click();
    else await page.getByRole('button', { name: '作品 26 を編集' }).click();
    await expect(page.getByRole('textbox', { name: 'タイトル', exact: true })).toBeFocused();
    await expect(page.locator('.admin-editor-row')).toBeVisible();
    await page.getByRole('button', { name: 'キャンセル' }).click();
    await expect(page.getByRole('button', { name: width <= 760 ? '作品 26 の操作' : '作品 26 を編集' })).toBeFocused();
    await page.getByRole('checkbox', { name: 'このページを全選択' }).check();
    await expect(page.getByText('25 件選択中')).toBeVisible();
    await page.getByRole('button', { name: '選択解除' }).click();
    await expect(page.getByRole('checkbox', { name: 'このページを全選択' })).toBeFocused();
    await page.getByRole('searchbox', { name: '作品名・投稿者を検索' }).fill('存在しない');
    await expect(page.getByText('該当する作品がありません。')).toBeVisible();
    await page.getByRole('button', { name: '検索をクリア' }).click();
    await expect(page.getByRole('searchbox', { name: '作品名・投稿者を検索' })).toBeFocused();
    await expect(page.getByText('1〜25 / 202 件')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test('editing preserves changes until discard or save', async ({ page }) => {
  await openAdmin(page);
  await page.getByRole('button', { name: '作品 1 を編集' }).click();
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('textbox', { name: 'タイトル', exact: true })).toBeFocused();
  await expect(page.getByRole('alert')).toContainText('必須');
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('変更した作品');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: 'キャンセル' }).click();
  await expect(page.getByRole('textbox', { name: 'タイトル', exact: true })).toHaveValue('変更した作品');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByRole('status')).toContainText('保存しました');
  await expect(page.locator('.admin-row-result')).toContainText('変更した作品');
  await expect(page.getByRole('button', { name: '変更した作品 を編集' })).toBeFocused();
  await page.reload();
  await expect(page.getByRole('button', { name: '変更した作品 を編集' })).toBeVisible();
});

test('mobile menu cycles focus and restores its trigger', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAdmin(page);
  const trigger = page.getByRole('button', { name: '作品 1 の操作' });
  await trigger.click();
  const buttons = page.locator('.admin-menu button:visible');
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(buttons.last()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('changing filter and page protects unsaved edits', async ({ page }) => {
  await openAdmin(page);
  await page.getByRole('button', { name: '作品 1 を編集' }).click();
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('未保存');
  page.once('dialog', dialog => dialog.dismiss());
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByRole('textbox', { name: 'タイトル', exact: true })).toHaveValue('未保存');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '次へ' }).click();
  await expect(page.getByText('26〜50 / 202 件')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'タイトル', exact: true })).toHaveCount(0);
});

for (const width of [1280, 390]) {
  test('visual feedback stays with the work at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await openAdmin(page);
    const row = page.locator('.admin-table tbody tr').first();
    await row.getByRole('checkbox').check();
    await expect(row).toHaveClass(/admin-row-selected/);
    await expect(page.locator('.admin-selection')).toHaveClass(/has-selection/);
    await page.getByRole('button', { name: '選択解除' }).click();
    await expect(page.getByText('選択を解除しました')).toBeVisible();
    await expect(row).not.toHaveClass(/admin-row-selected/);
    const trigger = width <= 760 ? row.getByRole('button', { name: '作品 1 の操作' }) : row.getByRole('button', { name: '作品 1 を編集' });
    await trigger.click();
    if (width <= 760) await page.getByRole('button', { name: '編集', exact: true }).click();
    await expect(row).toHaveClass(/admin-row-editing/);
    await expect(row.getByText('編集中')).toBeVisible();
    await page.getByRole('button', { name: 'キャンセル' }).click();
    await expect(row).toHaveClass(/admin-row-result/);
    await expect(row.getByText('編集をキャンセルしました')).toBeVisible();
    await expect(trigger).toBeFocused();
    const bounds = await row.boundingBox();
    const bar = await page.locator('.admin-selection').boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.y + bounds!.height).toBeGreaterThan(0);
    expect(bounds!.y).toBeLessThan(844);
    if (bar && bar.y <= 1) expect(bounds!.y + bounds!.height).toBeGreaterThan(bar.y + bar.height);
    await page.screenshot({ path: 'test-results/admin-feedback-' + width + '.png' });
  });
}
