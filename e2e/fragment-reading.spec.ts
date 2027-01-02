import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';
const samples: Record<string, string> = JSON.parse(readFileSync(new URL('./fixtures/fragment-samples.json', import.meta.url), 'utf8'));

for (const viewport of [{ width: 1366, height: 850 }, { width: 375, height: 667 }]) {
  for (const [name, body] of Object.entries(samples)) {
    test(`実記事の断片読み ${name} ${viewport.width}px`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/');
      await expect(page.locator('.entry-title-link').first()).toBeVisible();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]')?.length > 0);
      await page.evaluate(({ name, body }) => {
        const key = 'bunsho_novels_v2';
        const novels = JSON.parse(localStorage.getItem(key)!);
        novels.push({ ...novels[0], id: 'fragment-sample-' + name, title: name, body });
        localStorage.setItem(key, JSON.stringify(novels));
      }, { name, body });
      await page.goto('/read/fragment-sample-' + name);
      await expect(page.locator('.journal-pdf-control').getByRole('status')).toHaveCount(0);
      await page.getByRole('button', { name: '断片読み', exact: true }).click();
      const fragments = page.locator('.reader-fragment');
      await expect(fragments.first()).toBeVisible();
      const figures = page.locator('.reader-fragment figure.manuscript-quotation');
      await expect(figures.first().locator('blockquote')).toBeVisible();
      await expect(figures.first().locator('figcaption')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(viewport.width);
      await figures.first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `.e2e/fragment-${name}-${viewport.width}.png` });
      const bookmark = figures.first().locator('..').locator('.reader-fragment-bookmark');
      await bookmark.click();
      const index = await bookmark.getAttribute('data-fragment-index');
      await page.getByRole('button', { name: '全文', exact: true }).click();
      await page.getByRole('button', { name: `断片 ${index} のしおりから再開` }).click();
      await expect(page.locator('#reader-fragment-' + index)).toBeFocused();
      await expect(page.getByRole('status')).toContainText('から再開しました');
      const notes = page.locator('.reader-fragment .footnote-ref, .reader-fragment .margin-anchor');
      if (await notes.count()) {
        await notes.first().scrollIntoViewIfNeeded();
        await notes.first().click();
        await expect(page.locator('.margin-layer, .note-tooltip, .footnote-list').first()).toBeAttached();
      }
    });
  }
}
