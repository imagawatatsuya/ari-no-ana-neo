import { test, expect } from 'playwright/test';

for (const width of [375, 1366]) {
  test.describe('照応点検 ' + width, () => {
    test.use({ viewport: { width, height: 800 } });
    test('本文と説明欄を往復して修正できる', async ({ page }) => {
      await page.goto('/post');
      const body = page.getByRole('textbox', { name: '本文', exact: true });
      await body.fill('｜情報アーキテクチャ[^摩擦設計] と ｜抑止力[@非対称性]。\n\n[^摩擦設計]: 説明A\n[@非対称性]: 説明B');
      const panel = page.getByRole('region', { name: '原稿の照応点検' });
      await expect(panel).toContainText('情報アーキテクチャ');
      await panel.getByRole('button', { name: '説明欄へ' }).click();
      await expect(body).toBeFocused();
      await panel.getByRole('button', { name: '次の指摘' }).click();
      await expect(panel).toContainText('抑止力');
      await expect(body).toBeFocused();
      expect(await body.evaluate((el:HTMLTextAreaElement)=>el.value.slice(el.selectionStart,el.selectionEnd))).toContain('抑止力');
      await body.fill('｜情報アーキテクチャ[^]\n\n[^情報アーキテクチャ]: 説明A');
      await expect(panel).toHaveCount(0);
    });
  });
}

for (const width of [390, 1440]) {
  test('点検から別ページを開き未保存の編集を守る ' + width, async ({ page }) => {
    await page.setViewportSize({width, height: 800});
    await page.addInitScript(() => {
      const novels = Array.from({length: 60}, (_, i) => ({
        id: String(i+1), title: '作品' + i, author: '作者', date: '2026-01-01T00:00:00Z',
        body: i === 30 ? '｜甲[^乙]\n[^乙]: 説明' : '本文',
        viewCount: 0, commentCount: 0, voteCount: 0, voteSum: 0,
      }));
      localStorage.setItem('bunsho_novels_v2', JSON.stringify(novels));
    });
    await page.goto('/admin');
    await page.locator('input[type=password]').fill('e2e-local-only');
    await page.getByRole('button',{name:'ログイン'}).click();
    const saved = () => page.evaluate(() => localStorage.getItem('bunsho_novels_v2'));
    const before = await saved();
    await page.getByRole('searchbox').fill('作品5');
    const press = (name: string) => page.getByRole('button',{name,exact:true}).click();
    await press('全記事を点検');
    await press('編集して確認');
    const body = page.locator('#admin-edit-body');
    await expect(body).toHaveValue('｜甲[^乙]\n[^乙]: 説明');
    await expect(body).toBeFocused();
    await expect(page.getByRole('region',{name:'原稿の点検結果'})).toContainText('60件を点検');
    const edit = '｜甲[^]\n[^甲]: 説明';
    await body.fill(edit);
    const changes = page.getByRole('region',{name:'照応変更の確認'});
    await expect(changes).toBeVisible();
    await press('プレビュー');
    await page.locator('.preview-return-footer').click();
    await expect(changes).toBeVisible();
    await press('点検結果に戻る');
    await press('編集中の原稿へ');
    await expect(body).toHaveValue(edit);
    expect(await saved()).toBe(before);
  });
}
