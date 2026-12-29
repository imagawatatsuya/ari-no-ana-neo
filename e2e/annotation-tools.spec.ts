import { test, expect, type Locator } from 'playwright/test';

test.use({ viewport: { width: 375, height: 667 }, hasTouch: true });

async function select(area: Locator, start: number, end: number) {
  await area.focus();
  await area.evaluate((box: HTMLTextAreaElement, [a, b]) => box.setSelectionRange(a, b), [start, end]);
}
async function cursor(area: Locator) {
  return area.evaluate((box: HTMLTextAreaElement) => [box.selectionStart, box.selectionEnd]);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/post');
  await page.locator('.form-table input[type=text]').first().fill('組版の確認');
});

test('選択した言葉にルビ・傍注・脚注を挿入し、説明を再利用する', async ({ page }) => {
  const area = page.getByRole('textbox', { name: '本文', exact: true });
  const tool = (name: string) => page.getByRole('button', { name, exact: true });
  await area.fill('朝の雲と雲に霧。');
  await select(area, 2, 3);
  await tool('傍注').tap();
  await expect(area).toHaveValue('朝の｜雲[@]と雲に霧。\n\n[@雲]: ');
  await expect(area).toBeFocused();
  await page.keyboard.insertText('空の雲');
  const second = (await area.inputValue()).indexOf('と雲') + 1;
  await select(area, second, second + 1);
  await tool('傍注').tap();
  await expect(area).toHaveValue('朝の｜雲[@]と｜雲[@]に霧。\n\n[@雲]: 空の雲');
  const fog = (await area.inputValue()).indexOf('霧');
  await select(area, fog, fog + 1);
  await tool('脚注').tap();
  await page.keyboard.insertText('地上の霧');
  await select(area, 0, 1);
  await tool('ルビ').tap();
  await page.keyboard.insertText('あさ');
  await expect(area).toHaveValue('｜朝《あさ》の｜雲[@]と｜雲[@]に｜霧[^]。\n\n[@雲]: 空の雲\n\n[^霧]: 地上の霧');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(page.locator('ruby rt')).toHaveText('あさ');
  await expect(page.locator('.margin-anchor')).toHaveCount(2);
  await expect(page.locator('.footnote-list')).toContainText('地上の霧');
  await expect(page.locator('.annotation-warnings')).toHaveCount(0);
});

test('注釈の後から一部ずつ、または全体にルビを振れる', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const button = page.getByRole('button', { name: 'ルビ', exact: true });
  const fields = '\n\n[@夏目漱石]: 小説家。\n［＾出典］：作品名。';
  await area.fill('｜夏目漱石[@]の｜吾輩は猫である［＾出典］' + fields);
  for (const [word, reading] of [['夏目', 'なつめ'], ['漱石', 'そうせき'], ['吾輩は猫である', 'わがはいはねこである']]) {
    const index = (await area.inputValue()).indexOf(word);
    await select(area, index, index + word.length);
    await button.tap();
    await expect(area).toBeFocused();
    const caret = (await area.inputValue()).indexOf('《》') + 1;
    expect(caret).toBeGreaterThan(0);
    expect(await cursor(area)).toEqual([caret, caret]);
    await page.keyboard.insertText(reading);
  }
  const expected = '［｜夏目《なつめ》｜漱石《そうせき》］[@]の｜吾輩は猫である《わがはいはねこである》［＾出典］' + fields;
  await expect(area).toHaveValue(expected);
  await select(area, 2, 4);
  await button.tap();
  await expect(page.locator('.annotation-hint')).toContainText('読みがな');
  await expect(area).toHaveValue(expected);
  await page.getByRole('tab', { name: 'プレビュー' }).tap();
  await expect(page.locator('.note-term rt')).toHaveText(['なつめ', 'そうせき', 'わがはいはねこである']);
  await expect(page.locator('.margin-anchor')).toHaveCount(1);
  await expect(page.locator('.footnote-list')).toContainText('作品名。');
  await expect(page.locator('.annotation-warnings')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test('行番号から長文内に戻り、未記入の説明と欠落した欄を修正する', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const preview = page.getByRole('tab', { name: 'プレビュー' });
  const original = '冒頭。\n'.repeat(35) + '｜水［＠］と｜雲[^]。\n' + '本文。\n'.repeat(42) + '\n［＠水］：';
  await area.fill(original);
  await preview.click();
  const warnings = page.locator('.annotation-warnings');
  await expect(warnings.locator('li')).toHaveCount(2);
  await expect(warnings).toContainText('36行目');
  await expect(warnings).toContainText('80行目');
  await expect(page.getByRole('button', { name: '投稿する' })).toBeEnabled();
  await warnings.getByText('本文の該当箇所へ').click();
  await expect(area).toHaveValue(original);
  expect(await cursor(area)).toEqual([original.indexOf('｜雲'), original.indexOf('｜雲') + 5]);
  expect(await area.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await preview.click();
  await warnings.getByText('説明文の入力箇所へ').click();
  await page.keyboard.insertText('水の説明');
  await preview.click();
  await warnings.getByText('説明欄を追加').click();
  await page.keyboard.insertText('雲の説明');
  await expect(area).toHaveValue(original + '水の説明\n\n[^雲]: 雲の説明');
  await preview.click();
  await expect(warnings).toHaveCount(0);
});

test('記入例をコピーでき、空欄・未指定・重複・本文なしを区別する', async ({ page }) => {
  await page.evaluate(() => Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (s: string) => { document.body.dataset.sample = s; } },
  }));
  await page.getByRole('button', { name: '記法ガイド', exact: true }).click();
  await page.getByText('応用的な書き方').click();
  await expect(page.locator('.annotation-guide')).toContainText('［＠雲］：');
  await page.getByText('記入例をコピー').click();
  expect(await page.locator('body').getAttribute('data-sample')).toContain('水蒸気[^]とは異なる。\n\n[@湯げ]:');
  await page.getByText('複数ルビの例をコピー').click();
  expect(await page.locator('body').getAttribute('data-sample')).toContain('［｜夏目《なつめ》｜漱石《そうせき》］[@]\n\n[@夏目漱石]:');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.keyboard.press('Escape');
  await page.locator('textarea[maxlength="100000"]').fill('水[@]と｜山[^]\n\n[@]: 説明\n[^山]: 一\n[^山]: 二\n[@川]: 余り');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  const warnings = page.locator('.annotation-warnings');
  for (const phrase of ['範囲が分かりません', '言葉が空', '重複', '対応する箇所が本文にありません']) {
    await expect(warnings).toContainText(phrase);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
test('未選択・既存記法の内側・上限超過では原稿を変更しない', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const button = page.getByRole('button', { name: '傍注', exact: true });
  const hint = page.locator('.annotation-hint');
  await area.fill('｜朝《あさ》の雨');
  await button.tap();
  await expect(hint).toContainText('選択してください');
  await select(area, 1, 2);
  await button.tap();
  await expect(hint).toContainText('ルビの途中');
  await expect(area).toHaveValue('｜朝《あさ》の雨');
  const full = 'あいうえお。'.repeat(16666) + '最後です';
  await area.fill(full);
  await select(area, 0, 1);
  await button.tap();
  await expect(hint).toContainText('10万文字');
  expect((await area.inputValue()) === full).toBe(true);
});

test('複数のルビをまとめて傍注と脚注にし、範囲外の文字を強調しない', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const area = page.locator('textarea[maxlength="100000"]');
  const name = '｜夏目《なつめ》｜漱石《そうせき》';
  await area.fill('前' + name + 'と' + name + '後');
  for (const [tool, kind] of [['傍注', '@'], ['脚注', '^']]) {
    const start = tool === '傍注' ? 1 : (await area.inputValue()).lastIndexOf(name);
    await select(area, start, start + name.length);
    await page.getByRole('button', { name: tool, exact: true }).tap();
    expect((await area.inputValue()).endsWith('[' + kind + '夏目漱石]: ')).toBe(true);
    await page.keyboard.insertText(tool + 'の説明');
  }
  await expect(area).toHaveValue('前［' + name + '］[@]と［' + name + '］[^]後\n\n[@夏目漱石]: 傍注の説明\n\n[^夏目漱石]: 脚注の説明');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(page.locator('.annotation-warnings')).toHaveCount(0);
  await expect(page.locator('.article-paragraphs .note-term ruby rt')).toHaveText(['なつめ', 'そうせき', 'なつめ', 'そうせき']);
  const active = page.locator('.article-paragraphs .note-term.note-highlight');
  await page.locator('.margin-anchor').tap();
  await expect(active).toHaveText('夏目（なつめ）漱石（そうせき）');
  await expect(page.locator('.margin-layer')).toContainText('傍注の説明');
  await page.locator('.margin-layer .margin-close').tap();
  await page.locator('.footnote-ref-link').tap();
  await page.locator('.footnote-list .note-return-heading').tap();
  await expect(page.locator('.note-term').last()).toHaveClass(/note-highlight/);
  await expect(page.locator('.note-term').last()).toHaveText('夏目（なつめ）漱石（そうせき）');
});

test('ルビの途中は原稿を保ち、手入力の全角記法と最後の語を区別する', async ({ page }) => {
  const area = page.locator('textarea[maxlength="100000"]');
  const name = '｜夏目《なつめ》｜漱石《そうせき》';
  await area.fill(name);
  await select(area, 1, name.length);
  await page.getByRole('button', { name: '脚注', exact: true }).tap();
  await expect(page.locator('.annotation-hint')).toContainText('「｜」から「》」');
  await expect(area).toHaveValue(name);
  await area.fill('［' + name + '］［＠］と' + name + '[@]。[｜吾輩《わがはい》は猫である][^冒頭]。［｜霧《きり］[@]\n\n［＠夏目漱石］：全体\n[@漱石]: 一語\n[^冒頭]: 出典');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(page.locator('.article-paragraphs .note-term')).toHaveText(['夏目（なつめ）漱石（そうせき）', '漱石（そうせき）', '吾輩（わがはい）は猫である']);
  await expect(page.locator('.annotation-warnings li')).toHaveCount(1);
  await expect(page.locator('.annotation-warnings')).toContainText('最後まで');
});
