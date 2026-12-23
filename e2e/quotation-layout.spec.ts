import { test, expect } from 'playwright/test';

for (const width of [1280, 390]) {
  test(`引用と典拠の配置 ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/post');
    const area = page.getByRole('textbox', { name: '本文', exact: true });
    const source = '［＃ari:組版V1］\n［＃ari:引用］\n雨の火曜日、図書室に足を運んでくれた人は、前日の半分に減りました。\n\n二段落目。\n［＃ari:引用終わり］\n［＃ari:出典］『町だより』六月号「窓ぎわの机」初稿［＃ari:出典終わり］';
    await area.fill(source);
    await page.getByRole('tab', { name: 'プレビュー' }).click();
    const figure = page.locator('figure.manuscript-quotation');
    await expect(figure).toHaveCount(1);
    await expect(figure.locator('blockquote p')).toHaveCount(2);
    const caption = figure.locator('figcaption');
    await expect(caption).toContainText('町だより');
    await expect(caption).toHaveCSS('text-align', width < 640 ? 'start' : 'end');
    await caption.dblclick();
    await expect(area).toBeFocused();
  });
}
