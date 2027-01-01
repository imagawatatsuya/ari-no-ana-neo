import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';

const { story } = JSON.parse(readFileSync(new URL('./fixtures/fragment-samples.json', import.meta.url), 'utf8'));
for (const colorScheme of ['light', 'dark'] as const) {
  const dark = colorScheme === 'dark';
  const surface = dark ? 'rgb(52, 58, 63)' : 'rgb(221, 225, 230)';
  const rule = dark ? 'rgb(166, 200, 255)' : 'rgb(0, 67, 206)';
  const ink = dark ? 'rgb(176, 172, 164)' : 'rgb(68, 68, 68)';
  for (const mobile of [false, true]) {
    test.describe('注釈の強調 ' + colorScheme + (mobile ? ' タッチ' : ' PC'), () => {
      test.use({ colorScheme, hasTouch: mobile, isMobile: mobile,
        viewport: mobile ? { width: 375, height: 667 } : { width: 1366, height: 850 } });
      test('読み位置、下線、説明の左罫線とキーボードフォーカス', async ({ page }) => {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.goto('/');
        await page.locator('.entry-title-link').first().waitFor();
        // The seed is persisted in an effect after the list has rendered.
        await page.waitForFunction(() => JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]').length > 0);
        await page.evaluate(body => {
          const key = 'bunsho_novels_v2';
          const rows = JSON.parse(localStorage.getItem(key)!);
          rows.unshift({ ...rows[0], id: 'contrast', body });
          localStorage.setItem(key, JSON.stringify(rows));
        }, story);
        await page.goto('/read/contrast');
        const anchor = page.locator('.margin-anchor').first();
        const term = page.locator('.margin-source .note-term').first();
        await anchor.evaluate(el => el.scrollIntoView({ block: 'center' }));
        const before = (await anchor.boundingBox())!.y;
        if (mobile) await anchor.tap();
        else await term.hover();
        const note = page.locator(mobile ? '.margin-layer' : '.margin-rail aside').first();
        await expect(term).toHaveCSS('background-color', surface);
        await expect(term).toHaveCSS('text-decoration-color', rule);
        await expect(note).toHaveCSS('background-color', surface);
        await expect(note).toHaveCSS('color', ink);
        await expect.poll(() => note.evaluate(el => getComputedStyle(el).boxShadow)).toContain(rule);
        if (mobile) {
          await note.locator('.margin-close').tap();
          await expect(note).toHaveCount(0);
        } else {
          await page.mouse.move(0, 0);
          await expect(term).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        }
        expect(Math.abs((await anchor.boundingBox())!.y - before)).toBeLessThanOrEqual(1);
        const ref = page.locator('.footnote-ref-link').first();
        await ref.evaluate(el => el.scrollIntoView({ block: 'center' }));
        if (mobile) await ref.tap();
        else {
          await page.keyboard.press('Tab');
          await ref.focus();
          await expect(ref).toBeFocused();
          await expect(ref).toHaveCSS('outline-color', rule);
          await expect(ref).toHaveCSS('outline-width', '2px');
          await expect(page.locator('.footnote-tooltip-body')).toHaveCSS('background-color', surface);
          await page.keyboard.press('Escape');
          await expect(page.locator('.footnote-tooltip')).toHaveCount(0);
          await ref.press('Enter');
        }
        const current = page.locator('.footnote-list li.note-current');
        await expect(current).toHaveCSS('background-color', surface);
        await expect(current).toHaveCSS('color', ink);
        await current.locator('.note-return-heading').click();
        await expect(ref).toBeFocused();
        await expect(current).toHaveCount(0);
      });
    });
  }
}

test('ルビを含む傍注の強調で行の高さが変わらない', async ({ page }) => {
  await page.setViewportSize({width:1366, height:850});
  await page.goto('/post');
  await page.getByRole('textbox', { name: '本文', exact: true }).fill(
    '区別を［｜読解《どっかい》の｜根拠《こんきょ》］[@]として示す。\n\n[@読解の根拠]: 解説。');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  const anchor = page.locator('.margin-anchor');
  await expect(anchor).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const y = (await anchor.boundingBox())!.y;
  await anchor.hover();
  await expect(page.locator('.margin-rail aside')).toHaveClass(/margin-related/);
  expect(Math.abs((await anchor.boundingBox())!.y - y)).toBeLessThanOrEqual(1);
});

test('強制カラーでも傍注の対応を輪郭で示す', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Chromium forced colors emulation');
  await page.emulateMedia({ forcedColors: 'active' });
  await page.setViewportSize({ width: 1366, height: 850 });
  await page.goto('/post');
  await page.getByRole('textbox', { name: '本文', exact: true }).fill(story);
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await page.locator('.margin-anchor').first().hover();
  const note = page.locator('.margin-rail aside.margin-related');
  await expect(note).toHaveCSS('outline-style', 'solid');
  await expect(note).toHaveCSS('outline-width', '2px');
});
