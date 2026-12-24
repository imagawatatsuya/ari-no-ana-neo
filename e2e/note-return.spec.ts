import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';

const samples: Record<string, string> = JSON.parse(readFileSync(new URL('./fixtures/fragment-samples.json', import.meta.url), 'utf8'));
for (const width of [1366, 375]) for (const [name, body] of Object.entries(samples)) {
  test(`番号から本文へ戻る ${name} ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/');
    await expect(page.locator('.entry-title-link').first()).toBeVisible();
    await page.evaluate(({ name, body }) => {
      const key = 'bunsho_novels_v2';
      const novels = JSON.parse(localStorage.getItem(key)!);
      novels.push({ ...novels[0], id: 'note-sample-' + name, title: name, body });
      localStorage.setItem(key, JSON.stringify(novels));
    }, { name, body });
    await page.goto('/read/note-sample-' + name);
    const foot = page.locator('.footnote-ref-link').first();
    await foot.click();
    const item = page.locator('.footnote-list li').first();
    await expect(item).toHaveClass(/note-current/);
    await expect(page.locator('.footnote-list')).not.toContainText('本文に戻る');
    await item.locator('.note-return').click();
    await expect(foot).toBeFocused();
    const margin = page.locator('.margin-anchor').first();
    await margin.click();
    const panel = width > 1000 ? page.locator('.margin-rail aside').first() : page.locator('.margin-layer');
    await expect(panel).toBeVisible();
    if (width > 1000) await panel.locator('.note-return').click();
    else await panel.locator('.margin-close').click();
    await expect(margin).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
