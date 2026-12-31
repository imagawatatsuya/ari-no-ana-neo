import { test, expect, type Locator } from 'playwright/test';

test.use({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true });

const name = '［｜夏目《なつめ》｜漱石《そうせき》］［＠作家］';
const original = '冒頭。'.repeat(180) + name + 'は文豪。\n' + '山道を歩く。'.repeat(120)
  + name + 'の作品。｜作品[^作家]と[~昔|昔の本]。\n' + '終章。'.repeat(320)
  + '\n\n［＠作家］：小説家。\n続きの行。\n\n[^作家]: 出典。\n[~昔]: 旧記法。';

async function cursor(area: Locator, start: number, end = start) {
  await area.focus();
  await area.evaluate((a: HTMLTextAreaElement, [s, e]) => {
    a.setSelectionRange(s, e);
    a.dispatchEvent(new Event('select', { bubbles: true }));
  }, [start, end]);
}

const caret = (area: Locator) => area.evaluate((a: HTMLTextAreaElement) => a.selectionStart);

test.beforeEach(async ({ page }) => {
  await page.goto('/post');
  await page.locator('textarea[maxlength="100000"]').waitFor();
});

test('一括入力と下書きで境界線が一つだけ付き、原稿には入らない', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const rule = page.locator('.manuscript-boundary');
  await area.fill('本文。［普通の括弧］');
  await expect(rule).toHaveCount(0);
  await area.fill(original);
  await expect(rule).toHaveCount(1);
  // The divider renders before the asynchronous draft write is acknowledged.
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  await page.reload();
  await expect(area).toHaveValue(original);
  await expect(rule).toHaveCount(1);
  await page.getByRole('button', { name: '原稿末尾へ' }).tap();
  expect(await caret(area)).toEqual(original.length);
  const gap = () => area.evaluate(a => a.clientHeight + a.scrollTop
    - parseFloat(getComputedStyle(a).getPropertyValue('--divider-y')));
  await expect.poll(gap).toBeGreaterThan(80);
  expect(await gap()).toBeLessThan(240);
  await area.evaluate(a => { a.scrollTop -= 40; });
  const before = await area.evaluate(a => a.scrollTop);
  await expect.poll(() => page.locator('.manuscript-overlay > div').evaluate(el =>
    new DOMMatrix(getComputedStyle(el).transform).m42)).toBeCloseTo(-before, 0);
  await page.setViewportSize({ width: 667, height: 375 });
  await page.getByRole('button', { name: '原稿末尾へ' }).tap();
  await expect.poll(gap).toBeGreaterThan(80);
  await page.setViewportSize({ width: 375, height: 667 });
  await page.getByRole('button', { name: '原稿末尾へ' }).tap();
  await expect.poll(gap).toBeLessThan(240);
  await expect(area).toHaveValue(original);
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(rule).toBeHidden();
  await expect(page.locator('.margin-anchor')).toHaveCount(3);
  await page.getByRole('tab', { name: '入力', exact: true }).click();
  await area.fill('本文のみ');
  await expect(rule).toHaveCount(0);
});

test('復帰と回転後も短文・長文の横線は文字に重ならず、空行がなくても見える', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const area = page.locator('textarea[maxlength="100000"]');
  const position = () => area.evaluate(el => parseFloat(getComputedStyle(el).getPropertyValue('--divider-y')));
  async function checkPixels() {
    // Inspect the rendered control, not just the CSS position. A rule spans
    // almost the entire row; ink must not touch either side of that row.
    const png = await area.screenshot({ scale: 'css', caret: 'hide' });
    const result = await page.evaluate(async data => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + data;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(image, 0, 0);
      const w = image.width - 40;
      const pixels = ctx.getImageData(16, 2, w, image.height - 4).data;
      const rows = Array.from({ length: image.height - 4 }, (_, y) => {
        let count = 0;
        for (let x = 0; x < w; x++) if (pixels[(y * w + x) * 4] < 239) count++;
        return count;
      });
      const line = rows.findIndex(count => count > .95 * w);
      return { line, clear: line >= 2 && rows.slice(line - 2, line + 3).every((n, i) => i === 2 || n === 0) };
    }, png.toString('base64'));
    expect(result.line).toBeGreaterThanOrEqual(2);
    expect(result.clear).toBe(true);
  }
  for (const prefix of ['｜雲[@]\n', '｜雲[@]\n\n', '夏の雲。'.repeat(300) + '｜雲[@]\n']) {
    const value = prefix + '[@雲]: 白い雲。\n説明の続き。';
    await area.fill(value);
    await area.blur();
    await area.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(area).toHaveCSS('background-attachment', 'local');
    const y = await position();
    await area.evaluate(el => {
      el.style.setProperty('--divider-y', '1px');
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    await expect.poll(position).toBe(y);
    await checkPixels();
    await expect(area).toHaveValue(value);
  }
  await page.setViewportSize({ width: 667, height: 375 });
  await page.getByRole('button', { name: '原稿末尾へ' }).tap();
  await area.blur();
  await checkPixels();
  await area.fill('[@雲]: 白い雲。');
  await expect.poll(position).toBe(4);
});

test('同じ名前の脚注・傍注、複数出現、旧記法と改行後の説明を区別する', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const nav = page.locator('.note-navigation');
  const glow = page.locator('.manuscript-glow span').first();
  await area.fill(original);
  await cursor(area, original.lastIndexOf(name) + 4);
  await expect(nav).toContainText('2/2');
  await nav.getByText('「夏目漱石」の説明へ').tap();
  expect(await caret(area)).toEqual(original.indexOf('小説家'));
  await expect(glow).toBeVisible();
  await expect(glow).toHaveCount(0, {timeout: 2300});
  await page.keyboard.insertText('明治期の');
  await nav.getByText('本文の「夏目漱石」へ').tap();
  expect(await caret(area)).toEqual(original.lastIndexOf(name) + name.length);
  await expect(glow).toBeVisible();
  await nav.getByText('前', {exact:true}).tap();
  expect(await caret(area)).toEqual(original.indexOf(name) + name.length);
  await nav.getByText('次', {exact:true}).tap();
  expect(await caret(area)).toEqual(original.lastIndexOf(name) + name.length);
  const next = '本文の追加\n' + await area.inputValue();
  await area.fill(next);
  await cursor(area, next.indexOf('続きの行'));
  await nav.getByText('本文の「夏目漱石」へ').tap();
  expect(await caret(area)).toEqual(next.indexOf(name) + name.length);
  await cursor(area, next.indexOf('出典'));
  await nav.getByText('本文の「作品」へ').tap();
  expect(await caret(area)).toEqual(next.indexOf('と[~'));
  await cursor(area, next.indexOf('昔の本'));
  await nav.getByText('「昔の本」の説明へ').tap();
  expect(await caret(area)).toEqual(next.indexOf('旧記法'));
  await expect(area).toHaveValue(next);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test('挿入した2番目の注釈に戻り、対応が切れた説明欄を案内する', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const nav = page.locator('.note-navigation');
  await area.fill('｜雲[@]と雲。');
  await cursor(area, 6, 7);
  await page.getByRole('button', { name: '傍注', exact: true }).tap();
  await expect(page.locator('.manuscript-boundary')).toHaveCount(1);
  await page.keyboard.insertText('空の雲');
  await expect(nav).toContainText('2/2');
  await nav.getByText('本文の「雲」へ').tap();
  expect(await caret(area)).toEqual('｜雲[@]と｜雲[@]'.length);
  await area.fill('｜雨[^]。\n\n[@雲]: 空の雲');
  await cursor(area, 3);
  await nav.getByText('「雨」の説明欄を追加').tap();
  await page.keyboard.insertText('空から降る水滴');
  await expect(area).toHaveValue('｜雨[^]。\n\n[@雲]: 空の雲\n\n[^雨]: 空から降る水滴');
  await cursor(area, 14);
  await expect(nav).toContainText('本文に対応する箇所がありません');
});

test('実際のクリップボードから一括貼り付けし、移動前のスクロール位置と原稿を保持する', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Clipboard permissions are Chromium-specific');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const area = page.locator('textarea[maxlength="100000"]');
  const nav = page.locator('.note-navigation');
  const value = '始まり。\n'.repeat(45) + '｜空[@]を見上げる。\n' + '続き。\n'.repeat(65) + '\n[@空]: 説明';
  await page.evaluate(s => navigator.clipboard.writeText(s), value);
  await area.focus();
  await area.press('Control+v');
  await expect(area).toHaveValue(value);
  await expect(page.locator('.manuscript-boundary')).toHaveCount(1);
  await cursor(area, value.indexOf('空'));
  const scroll = await area.evaluate(a => {
    a.scrollTop = parseFloat(getComputedStyle(a).lineHeight) * 43;
    return a.scrollTop;
  });
  await nav.getByText('「空」の説明へ').tap();
  expect(await caret(area)).toBe(value.indexOf('説明'));
  await nav.getByText('本文の「空」へ').tap();
  expect(await caret(area)).toBe(value.indexOf('を見'));
  await expect.poll(() => area.evaluate(a => a.scrollTop)).toBeCloseTo(scroll, 0);
  await area.press('Control+a');
  await area.press('Control+c');
  expect((await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')).toBe(value);
});

test('移動した説明を離れて別の欄から直接戻ると先頭を選ぶ', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const nav = page.locator('.note-navigation');
  const draft = '｜水[^]と｜水[^]の｜雲[@]。\n\n[^水]: 水の説明\n[@雲]: 雲の説明';
  await area.fill(draft);
  await cursor(area, draft.indexOf('と') + 2);
  await nav.getByText('「水」の説明へ').tap();
  await expect(nav).toContainText('2/2');
  await cursor(area, draft.indexOf('雲の説明'));
  await expect(nav).toContainText('本文の「雲」へ');
  await cursor(area, draft.indexOf('水の説明'));
  await expect(nav).toContainText('1/2');
  await nav.getByText('本文の「水」へ').tap();
  expect(await caret(area)).toBe(draft.indexOf('と'));
});

test('Windows改行の一括入力で隣接した旧脚注とプレビューからの移動がずれない', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const nav = page.locator('.note-navigation');
  const original = '夏の空[^a][^b][^a]。\r\n\r\n[^a]: 青空\r\n続き\r\n[^b]: 夏\r\n[@雲]: ';
  await area.fill(original);
  const raw = await area.inputValue();
  await cursor(area, raw.indexOf('b'));
  await nav.getByText('「b」の説明へ').tap();
  expect(await caret(area)).toBe(raw.lastIndexOf('夏'));
  await page.keyboard.insertText('初');
  expect(await area.inputValue()).toBe(raw.replace(']: 夏', ']: 初夏'));
  await nav.getByText('本文の「b」へ').tap();
  expect(await caret(area)).toBe(raw.indexOf('[^a]。'));
  await cursor(area, raw.indexOf('続き'));
  await nav.getByText('本文の「a」へ').tap();
  expect(await caret(area)).toBe(raw.indexOf('[^b]'));
  await nav.getByText('次', { exact: true }).tap();
  expect(await caret(area)).toBe(raw.indexOf('。'));
  await page.getByRole('tab', {name:'プレビュー'}).click();
  await page.locator('.annotation-warnings').getByText('説明文の入力箇所へ').click();
  expect(await caret(area)).toBe((await area.inputValue()).length);
});
