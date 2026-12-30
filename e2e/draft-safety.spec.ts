import { test, expect } from 'playwright/test';

const body = 'textarea[maxlength="100000"]';
test('同じ下書きを編集した別タブの保存を消去しない', async ({ page, context }) => {
  await page.goto('/post');
  await page.locator(body).fill('元の原稿');
  const other = await context.newPage();
  await other.goto('/post');
  await expect(other.locator(body)).toHaveValue('元の原稿');
  await other.locator(body).fill('別タブで編集');
  await other.getByText(/この端末に保存済み/).first().waitFor();
  page.on('dialog', d => d.accept());
  await page.getByRole('button', { name: 'クリア' }).click();
  await expect(page.locator(body)).toHaveValue('');
  await page.reload();
  await expect(page.locator(body)).toHaveValue('別タブで編集');
});

test('保存を拒否されたときは通知して原稿をダウンロードできる', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { get: () => { throw new Error('blocked'); } });
    Storage.prototype.setItem = () => { throw new DOMException('full','QuotaExceededError'); };
  });
  await page.goto('/post');
  await page.locator(body).fill('　保存失敗\n\n｜原稿《げんこう》');
  await expect(page.getByText(/この端末に保存できません/)).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: '原稿一式（JSON）' }).click();
  const { readFile } = await import('node:fs/promises');
  expect(JSON.parse(await readFile(await (await download).path(), 'utf8')).content).toBe('　保存失敗\n\n｜原稿《げんこう》');
});

for (const width of [375, 390, 1366]) test('旧原稿の検証移行と保存停止 ' + width, async ({page}) => {
  await page.setViewportSize({ width, height: 760 });
  await page.emulateMedia({colorScheme: width === 390 ? 'dark' : 'light'});
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('ari_post_draft_v1', JSON.stringify({ title: '旧原稿', body: '　書き出し\n\n末尾' })));
  await page.goto('/post');
  await expect(page.locator(body)).toHaveValue('　書き出し\n\n末尾');
  expect(await page.evaluate(() => localStorage.getItem('ari_post_draft_v1'))).toBeNull();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  page.on('dialog', d => d.accept());
  await page.getByLabel('この端末に保存しない').click();
  await expect(page.getByLabel('この端末に保存しない')).toBeChecked();
  await expect(page.getByText('端末への保存はオフです')).toBeVisible();
  await page.locator(body).fill('一時入力');
  await page.reload();
  await expect(page.locator(body)).toHaveValue('');
  await expect(page.getByLabel('この端末に保存しない')).toBeChecked();
  await page.getByLabel('この端末に保存しない').click();
  await expect(page.getByLabel('この端末に保存しない')).not.toBeChecked();
  await expect(page.locator(body)).toHaveValue('　書き出し\n\n末尾');
  await page.locator(body).fill('復元'.repeat(50000));
  await expect.poll(() => page.locator(body).evaluate((el: HTMLTextAreaElement) => el.value.length)).toBe(100000);
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  await page.reload();
  await expect.poll(() => page.locator(body).evaluate((el: HTMLTextAreaElement) => el.value.length)).toBe(100000);
});

test('読み取れない旧形式は消去せず、別タブの変更は別原稿に保存', async ({page,context}) => {
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('ari_post_draft_v1','broken'));
  await page.goto('/post');
  await expect(page.getByText(/以前の下書きを読み込めません/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('ari_post_draft_v1'))).toBe('broken');

  await page.locator(body).fill('元の原稿');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  const second = await context.newPage();
  await second.goto('/post');
  await expect(second.locator(body)).toHaveValue('元の原稿');
  await second.locator(body).fill('第二の版');
  await expect(second.getByText(/この端末に保存済み/)).toBeVisible();
  await page.locator(body).fill('第一の版');
  await page.getByRole('button',{name:'別の原稿として保存'}).click();
  await expect(page.getByText('退避原稿の確認（2件）')).toBeVisible();
  await page.reload();
  await expect(page.locator(body)).toHaveValue('第一の版');
  expect(await page.evaluate(() => localStorage.getItem('ari_post_draft_v1'))).toBe('broken');
});

test('別タブで保存を停止しても以前の版を消去せず、その後の入力は残さない',async ({page,context}) => {
  await page.goto('/post');
  await page.locator(body).fill('残す版');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  const other = await context.newPage();
  await other.goto('/post');
  await expect(other.locator(body)).toHaveValue('残す版');
  await page.getByLabel('この端末に保存しない').click();
  await expect(other.getByLabel('この端末に保存しない')).toBeChecked();
  await other.locator(body).fill('端末に残さない');
  await other.reload();
  await expect(other.locator(body)).toHaveValue('');
  await other.getByLabel('この端末に保存しない').click();
  await expect(other.getByText(/退避原稿の確認/)).toHaveCount(0);
  await other.reload();
  await expect(other.locator(body)).toHaveValue('残す版');
});

test('投函口は一時保存1件、投稿前に不可逆性を案内',async({page,context})=>{
  const other=await context.newPage();
  await Promise.all([page.goto('/post'),other.goto('/post')]);
  for(const p of [page,other]) await expect(p.locator(body)).toBeVisible();
  await page.locator('.form-table input[type=text]').first().fill('題');
  await page.locator(body).fill('原稿');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  await expect(page.getByText(/退避原稿の確認/)).toHaveCount(0);
  await other.locator(body).fill('別タブ');
  await expect(other.getByText('別の原稿として保存')).toBeVisible();
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await expect(page.getByText('投稿後の編集・削除はできません。')).toBeVisible();
  await expect(page.getByRole('button',{name:'投稿する'})).toBeEnabled();
});
