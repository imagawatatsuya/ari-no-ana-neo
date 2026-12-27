import { expect, test } from 'playwright/test';

for (const width of [375, 1366]) {
  test.describe('リスト組版 ' + width, () => {
    test.use({ viewport: { width, height: 750 }, isMobile: width === 375, hasTouch: width === 375 });
    test('番号と折り返し、入れ子、傍注、断片読み', async ({ page }) => {
      await page.goto('/');
      await page.locator('.entry-title-link').first().waitFor();
      await page.evaluate(() => {
        const key = 'bunsho_novels_v2';
        const rows = JSON.parse(localStorage.getItem(key)!);
        const body = ['［＃ari:組版V1］', '１．章題', '', '［＃太字］序文', '続き［＃太字終わり］', '9. ' + '雨が降る。'.repeat(20),
          '   ・｜雨[@]と｜水滴[^]', '   ・｜硝子《ガラス》', '10. 次の項目', '',
          '２．次章', '', '・単独', '', '[@雨]: 雨の説明', '[^水滴]: 水滴の説明'].join('\n');
        rows.unshift({ ...rows[0], id: 'list-sample', body, authorIndentMode: 'jisage' });
        localStorage.setItem(key, JSON.stringify(rows));
      });
      await page.goto('/read/list-sample');
      for (const fragmented of [false, true]) {
        if (fragmented) await page.getByRole('button', { name: '断片読み', exact: true }).click();
        const items = page.locator('ol.manuscript-list > li > div');
        await expect(items).toHaveCount(2);
        await expect(page.locator('.manuscript-太字').first()).toContainText('序文');
        await expect(page.locator('ul.manuscript-list > li')).toHaveCount(2);
        const x = await items.evaluateAll(els => {
          const range = document.createRange();
          range.selectNodeContents(els[0].firstChild!);
          return [...Array.from(range.getClientRects(), r => r.x), els[1].getBoundingClientRect().x];
        });
        expect(x.length).toBeGreaterThan(2);
        expect(Math.max(...x) - Math.min(...x)).toBeLessThan(1);
        const anchor = page.locator('.manuscript-list .margin-anchor');
        if (width === 375) await anchor.tap(); else await anchor.click();
        const panel = page.locator(width === 375 ? '.margin-layer' : '.margin-rail aside.note-current');
        await expect(panel).toBeVisible();
        await panel.locator('.note-return-heading').click();
        await expect(anchor).toBeInViewport();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    });
  });
}
