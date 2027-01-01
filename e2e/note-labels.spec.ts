import { test, expect } from 'playwright/test';
import { checkEarlyReturn } from './early-note-return';

test('脚注のクリック判定中に本文に戻ってもフォーカスを奪わない',async({page})=>{
  await page.setViewportSize({width:390,height:850});
  await page.goto('/post');
  await page.getByRole('textbox',{name:'本文',exact:true}).fill('合成の｜用語[^]。\n\n[^用語]: 確認用の説明。');
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await checkEarlyReturn(page);
});

for (const width of [900, 390, 320]) {
  test(`注釈の語句と番号を照合して戻る ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/post');
    const area = page.getByRole('textbox', { name: '本文', exact: true });
    await area.fill('三つの｜書き方[^]と｜延べ人数[@]を確認した。\n\n[^書き方]: 記録の区分。\n[@延べ人数]: 入室回数の合計。');
    await page.getByRole('tab', { name: 'プレビュー' }).click();
    const foot = page.getByRole('link', { name: '脚注 1、書き方', exact: true });
    await foot.click();
    await expect(page.locator('#footnote-1 .note-caption')).toHaveText('書き方');
    await page.locator('#footnote-1 .note-return-heading').click();
    await expect(foot).toBeFocused();
    await expect(foot).toBeInViewport();
    const margin = page.getByRole('button', { name: '傍注 1、延べ人数' });
    await margin.click();
    await expect(page.locator('.margin-layer .note-caption')).toContainText('延べ人数');
    await page.getByRole('button', { name: '閉じる', exact: true }).click();
    await expect(page.locator('.margin-layer')).toHaveCount(0);
  });
}
