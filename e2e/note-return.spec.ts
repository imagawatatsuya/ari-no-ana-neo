import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';

const samples: Record<string, string> = JSON.parse(readFileSync(new URL('./fixtures/fragment-samples.json', import.meta.url), 'utf8'));
for (const width of [1366, 375]) for (const [name, body] of Object.entries(samples)) {
  test(`番号から本文へ戻る ${name} ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/');
    await expect(page.locator('.entry-title-link').first()).toBeVisible();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]')?.length > 0);
    await page.evaluate(({ name, body }) => {
      const key = 'bunsho_novels_v2';
      const novels = JSON.parse(localStorage.getItem(key)!);
      novels.push({ ...novels[0], id: 'note-sample-' + name, title: name, body });
      localStorage.setItem(key, JSON.stringify(novels));
    }, { name, body });
    await page.goto('/read/note-sample-' + name);
    const foot = page.locator('.footnote-ref-link').first();
    await foot.evaluate(element => {
      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      scrollBy(0, -100);
    });
    const originalY = (await foot.boundingBox())!.y;
    await foot.focus();
    await foot.press('Enter');
    const item = page.locator('.footnote-list li').first();
    await expect(item).toHaveClass(/note-current/);
    await expect(item.locator('.note-return-heading')).toBeFocused();
    await expect(item.locator('.note-return-tail')).toHaveText('↩ 本文へ');
    const headingReturn = item.locator('.note-return-heading');
    await expect(headingReturn).toBeVisible();
    await expect(headingReturn).toContainText(await item.locator('.note-caption').innerText());
    await item.locator('.note-return-heading').click();
    await expect(foot).toBeFocused();
    expect(Math.abs((await foot.boundingBox())!.y - originalY)).toBeLessThanOrEqual(1);
    const margin = page.locator('.margin-anchor').first();
    await margin.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const originalMarginY = (await margin.boundingBox())!.y;
    await margin.click();
    const panel = width > 1000 ? page.locator('.margin-rail aside').first() : page.locator('.margin-layer');
    await expect(panel).toBeVisible();
    const marginHeadingReturn = panel.locator('.note-return-heading');
    await expect(marginHeadingReturn).toBeVisible();
    await marginHeadingReturn.click();
    if (width <= 1000) await panel.waitFor({ state: 'detached' });
    await expect(margin).toBeFocused();
    expect(Math.abs((await margin.boundingBox())!.y - originalMarginY)).toBeLessThanOrEqual(1);
    if (width > 1000) {
      await margin.click();
      const tailReturn = panel.locator('.note-return-tail');
      await expect(tailReturn).toBeVisible();
      await tailReturn.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await tailReturn.click();
      await expect(margin).toBeFocused();
      expect(Math.abs((await margin.boundingBox())!.y - originalMarginY)).toBeLessThanOrEqual(1);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}
