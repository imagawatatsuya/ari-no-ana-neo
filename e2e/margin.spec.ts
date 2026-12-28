import { test, expect, type Page } from 'playwright/test';

async function preview(page: Page, body: string) {
  await page.goto('/post');
  await page.locator('.form-table input[type="text"]').first().fill('傍注のある作品');
  await page.locator('textarea[maxlength="100000"]').fill(body);
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(page.locator('.margin-anchor').first()).toBeVisible();
}

test('wide preview separates adjacent notes and retains footnotes and links', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 840 });
  await preview(page, '漱石[~a]の小説[~b]。出典[^a]。[~未定義]\n\n[^a]: 脚注です。\n[~a]: 長い説明。'.concat('本文。'.repeat(50), '\n\n次の段落。\n[~b]: https://www.aozora.gr.jp/'));
  await expect(page.locator('.footnote-list')).toContainText('脚注です。');
  await expect(page.locator('.article-paragraphs')).toContainText('[~未定義]');
  const notes = page.locator('.margin-rail aside');
  await expect(notes).toHaveCount(2);
  await expect(notes.first()).toBeVisible();
  await expect(notes.first()).toContainText('次の段落。');
  await expect(notes.last().getByRole('link')).toHaveAttribute('href', 'https://www.aozora.gr.jp/');
  const first = (await notes.first().boundingBox())!;
  const second = (await notes.last().boundingBox())!;
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  await page.locator('.margin-anchor').last().click();
  await expect(notes.last()).toBeFocused();
});

test('連続して傍注を切り替えても現在の読書位置を保つ', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await preview(page, Array.from({ length: 5 }, (_, i) =>
    '本文の続き。'.repeat(50) + '｜言葉' + i + '[@]'
  ).join('\n\n') + '\n\n' + Array.from({ length: 5 }, (_, i) =>
    '[@言葉' + i + ']: 説明' + i
  ).join('\n'));
  const anchors = page.locator('.margin-anchor');
  const panel = page.locator('.margin-layer');
  await expect(anchors).toHaveCount(5);
  for (const i of [0, 1, 2, 3, 4, 3, 1, 0]) {
    const anchor = anchors.nth(i);
    await anchor.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const before = (await anchor.boundingBox())!.y;
    await anchor.click();
    await expect(panel).toHaveAttribute('aria-label', '傍注 ' + (i + 1));
    await expect(panel.locator('.note-text')).toHaveText('説明' + i);
    expect(Math.abs((await anchor.boundingBox())!.y - before)).toBeLessThan(100);
    await expect(page.locator('.margin-anchor[aria-expanded="true"]')).toHaveCount(1);
  }
  await anchors.first().click();
  await expect(panel).toHaveCount(0);
});

test('マウスとキーボードで本文と対応する傍注を強調する', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 840 });
  await preview(page, '｜雲[@]と｜雨[@]。\n\n[@雲]: 雲の説明\n[@雨]: 雨の説明');
  const sources = page.locator('.margin-source');
  const notes = page.locator('.margin-rail aside');
  await sources.nth(0).locator('.note-term').hover();
  await expect(sources.nth(0)).toHaveClass(/margin-related/);
  await expect(notes.nth(0)).toHaveClass(/margin-related/);
  await expect(notes.nth(1)).not.toHaveClass(/margin-related/);
  await notes.nth(1).hover();
  await expect(sources.nth(1)).toHaveClass(/margin-related/);
  await expect(notes.nth(0)).not.toHaveClass(/margin-related/);
  await page.locator('.article-paragraphs p').first().hover({ position: { x: 150, y: 5 } });
  await expect(page.locator('.margin-related')).toHaveCount(0);
  await page.locator('.margin-anchor').first().focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await expect(notes.nth(0)).toHaveClass(/margin-related/);
});

test('タッチで対象語と番号から開き、アニメーション中も切り替えられる', async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL, viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await preview(page, '｜雲[@]と｜雨[@]と｜風[@]。\n\n[@雲]: 雲の説明\n[@雨]: 雨の説明\n[@風]: 風の説明');
    const terms = page.locator('.margin-source .note-term');
    const anchors = page.locator('.margin-anchor');
    const panel = page.locator('.margin-layer');
    await terms.nth(0).tap();
    await expect(panel).toHaveAttribute('aria-label', '傍注 1');
    await anchors.nth(1).tap();
    await expect(panel).toHaveAttribute('aria-label', '傍注 2');
    await terms.nth(2).tap();
    await expect(panel).toHaveAttribute('aria-label', '傍注 3');
    await expect(page.locator('.margin-related')).toHaveCount(0);
    await panel.getByRole('button', { name: '閉じる' }).tap();
    await expect(panel).toHaveCount(0);
  } finally {
    await context.close();
  }
});

test('narrow preview opens above the footer, restores position and focus', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await preview(page, '前の段落。\n\n'.repeat(22) + '最後の行[~1]。\n\n[~1]: ' + '長い説明。'.repeat(250));
  const anchor = page.locator('.margin-anchor');
  await anchor.evaluate(el => el.scrollIntoView({ block: 'center' }));
  const before = await page.evaluate(() => scrollY);
  // Record both animations before the closing panel leaves the DOM.
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (frames, options) {
      const animation = animate.call(this, frames, options);
      if (this.classList.contains('margin-layer') && Array.isArray(frames)) {
        const path = frames.map(frame => frame.transform).join(' → ');
        document.body.dataset.marginSlides = (document.body.dataset.marginSlides || '') + path + ';';
      }
      return animation;
    };
  });
  await anchor.click();
  const panel = page.locator('.margin-layer');
  await expect(panel).toBeVisible();
  await expect(anchor).toHaveAttribute('aria-expanded', 'true');
  const box = (await panel.boundingBox())!;
  expect(box.y).toBeGreaterThan(65);
  expect(box.y).toBeGreaterThanOrEqual((await anchor.boundingBox())!.y + (await anchor.boundingBox())!.height - 1);
  expect(box.y + box.height).toBeLessThanOrEqual((await page.locator('.post-form-actions').boundingBox())!.y + 1);
  await panel.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  expect(await panel.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
  const readingPosition = await page.evaluate(() => scrollY);
  await panel.evaluate(el => { el.scrollTop = el.scrollHeight; });
  expect(await panel.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThanOrEqual(1);
  expect(await page.evaluate(() => scrollY)).toBe(readingPosition);
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-margin-slides',
    'translateX(-100%) → translateX(0);translateX(0) → translateX(-100%);');
  await expect(anchor).toBeFocused();
  expect(Math.abs(await page.evaluate(() => scrollY) - before)).toBeLessThanOrEqual(1);
});

test('oversized source uses in-flow note and closes from its end', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 480 });
  await preview(page, '[~x|' + '長く折り返す注記元。'.repeat(42) + ']\n\n[~x]: 末尾まで読める説明。');
  await page.locator('.margin-anchor').click();
  await expect(page.locator('.margin-layer')).toContainText('末尾まで読める説明。');
  await page.getByRole('button', { name: '閉じる', exact: true }).click();
  await expect(page.locator('.margin-layer')).toHaveCount(0);
  await expect(page.locator('.margin-anchor')).toBeFocused();
});

test('reading and fragment mode keep the source attached through resize and reduced motion', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await preview(page, '冒頭。\n\n｜人物[@] ' + '旅人の見た景色。'.repeat(24) + '\n\n続き。\n\n[@人物]: 旅について。');
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '投稿する' }).click();
  await page.locator('.entry-title-link').filter({ hasText: '傍注のある作品' }).click();
  await page.getByRole('button', { name: '断片読み', exact: true }).click();
  const anchor = page.locator('.margin-anchor').first();
  await anchor.press('Enter');
  await expect(page.locator('.margin-layer')).toBeVisible();
  await page.setViewportSize({ width: 375, height: 280 });
  await expect(page.locator('.margin-layer')).toBeVisible();
  await page.setViewportSize({ width: 768, height: 900 });
  await expect(page.locator('.margin-layer')).toHaveCount(1);
  await anchor.click();
  await expect(page.locator('.margin-layer')).toHaveCount(0);
  await expect(anchor).toBeFocused();
  await anchor.press('Space');
  await expect(page.locator('.margin-layer')).toBeVisible();
  await page.locator('.margin-layer').click({ position: { x: 20, y: 20 } });
  await expect(page.locator('.margin-layer')).toHaveCount(0);
});


test('CRLF notes in Ryuseigai keep the reader scrollable and clean up on navigation', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/');
  await expect(page.locator('.entry-title-link').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('bunsho_novels_v2') !== null)).toBe(true);
  await page.evaluate(() => {
    const key = 'bunsho_novels_v2';
    const novels = JSON.parse(localStorage.getItem(key)!);
    novels.push({
      ...novels[0], id: 'margin-crlf', isRyuseigai: true,
      body: '注記元[~1]。\r\n\r\n[~1]: 一段落目。\r\n\r\n二段落目。\r\n[^a]: 脚注。',
    });
    localStorage.setItem(key, JSON.stringify(novels));
  });
  await page.goto('/ryuseigai/read/margin-crlf');
  const original = await page.evaluate(() => document.documentElement.style.overflowY);
  await page.getByRole('button', { name: '傍注 1' }).click();
  await expect(page.locator('.margin-layer')).toContainText('二段落目。');
  await expect(page.locator('.margin-layer')).not.toContainText('脚注。');
  expect(await page.evaluate(() => document.documentElement.style.overflowY)).toBe(original);
  await page.getByRole('link', { name: '← 流星垓へ戻る' }).first().press('Enter');
  await expect(page.locator('.ryuseigai-entry').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.style.overflowY)).toBe(original);
});

test('ruby, footnotes and margin notes coexist in preview and fragmented reading', async ({ page }) => {
  const body = Array.from({ length: 5 }, (_, i) =>
    '山道を歩く。'.repeat(25) + '｜夏目漱石《なつめそうせき》[@]の｜作品' + i + '［＾］。'
  ).join('\n\n') + '\n\n' + Array.from({ length: 5 }, (_, i) =>
    '[^作品' + i + ']: 脚注の内容'
  ).join('\n') + '\n[@夏目漱石]: 傍注の内容';
  await preview(page, body);
  const verify = async () => {
    await expect(page.locator('.article-paragraphs ruby rt')).toHaveText(Array(5).fill('なつめそうせき'));
    await expect(page.locator('.margin-anchor')).toHaveCount(5);
    await expect(page.locator('.footnote-list li')).toHaveCount(5);
  };
  await verify();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: '投稿する' }).click();
  await page.locator('.entry-title-link').filter({ hasText: '傍注のある作品' }).click();
  await verify();
  await page.getByRole('button', { name: '断片読み', exact: true }).click();
  await verify();
});

test.describe('mobile annotations', () => {
  test.use({ isMobile: true, hasTouch: true, deviceScaleFactor: 2, viewport: { width: 375, height: 667 } });
  test('茶わんの湯 highlights only the source term and closes without a footer row', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const cases = [
      ['湯の面からは白い｜湯げ[@]', '湯げ'],
      ['その滴の｜心《しん》[@]', '心'],
      ['ちょうど｜竜巻《たつまき》[@]', '竜巻'],
      ['地面から｜何尺[@]', '何尺'],
      ['そして｜雹《ひょう》[@]', '雹'],
      ['ところでは湯は｜冷えて重くなり[@]', '冷えて重くなり'],
      ['ところとの境で｜光が曲がる[@]', '光が曲がる'],
      ['その直前の文章[~8|小さな｜雲《くも》]', '小さな雲'],
    ];
    await preview(page, cases.map(([line]) => line).join('\n') + '\n\n' +
      cases.map(([, word], i) => (i === 7 ? '[~8]' : '[@' + word + ']') + ': 解説。').join('\n'));
    const panel = page.locator('.margin-layer');
    const marked = page.locator('.article-paragraphs p .note-highlight');
    const term = () => marked.evaluate(el => {
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('rp,rt').forEach(node => node.remove());
      return copy.textContent;
    });
    for (const [i, [, expected]] of cases.entries()) {
      const anchor = page.locator('.margin-anchor').nth(i);
      await anchor.tap();
      await expect(panel).toBeVisible();
      expect(await term()).toBe(expected);
      const close = panel.getByRole('button', { name: '閉じる' });
      await expect(close).toHaveText('✕');
      expect((await panel.boundingBox())!.height).toBeLessThan(80);
      await expect(panel.locator('.note-caption')).toContainText(expected);
      await (i % 2 ? panel.locator('.note-text') : close).tap();
      await expect(panel).toHaveCount(0);
      expect(await term()).toBe(expected);
    }
  });

  test('full-width notes, shared definitions, custom IDs and legacy markers', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await preview(page, '前の語｜雲《くも》［＠］と|雲[@]。｜雨［＾］と｜降雨[^雨]。｜長い説明［＠別名］。旧記法[~1]旧脚注[^1]。\n\n' +
      '［＾１］：未使用\n[@別名]: 補足\n[^1]: 旧脚注\n［＠雲］：雲の注\n[~1]: 旧傍注\n［＾雨］：雨の注');
    await expect(page.getByRole('alert')).toContainText('対応する箇所が本文にありません');
    await expect(page.locator('ruby rt')).toHaveText('くも');
    await expect(page.locator('.margin-anchor')).toHaveText(['※1', '※2', '※3', '※4']);
    await expect(page.locator('.footnote-ref-link')).toHaveText(['[1]', '[1]', '[2]']);
    await expect(page.locator('.footnote-list li')).toHaveCount(2);
    for (const [i, text] of ['雲の注', '雲の注', '補足', '旧傍注'].entries()) {
      await page.locator('.margin-anchor').nth(i).tap();
      await expect(page.locator('.margin-layer .note-text')).toHaveText(text);
      if (i === 3) {
        await expect(page.locator('.article-paragraphs p .note-highlight')).toHaveText('※4');
      }
      await page.locator('.margin-layer .margin-close').tap();
    }
    for (const [i, text] of ['雨', '降雨', '[2]'].entries()) {
      await page.locator('.footnote-ref-link').nth(i).tap();
      await page.locator('.footnote-list li.note-current .note-return-heading').tap();
      await expect(page.locator('.article-paragraphs p .note-highlight')).toHaveText(text);
    }
  });

  test('preview diagnoses invalid, undefined and duplicate notes', async ({ page }) => {
    await preview(page, '｜水[@] 無指定[^] ｜欠落［＾］\n\n[@水]: 一\n［＠水］：二');
    const warning = page.getByRole('alert');
    await expect(warning).toContainText('説明したい言葉の前');
    await expect(warning).toContainText('説明欄がありません');
    await expect(warning).toContainText('重複');
  });

  test('unreferenced definition-like lines do not hide the rest of an article', async ({ page }) => {
    await page.goto('/post');
    await page.locator('textarea[maxlength="100000"]').fill('手紙\n[@宛先]: 読者へ\n最後の一行。');
    await page.getByRole('tab', { name: 'プレビュー' }).click();
    await expect(page.locator('.article-paragraphs')).toContainText('最後の一行。');
    await expect(page.getByRole('alert')).toContainText('対応する箇所が本文にありません');
  });

  test('notes open between wrapped lines and scroll only to reveal trailing context', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await preview(page, '前の段落。\n\n'.repeat(22) + '前の行。\n水仙[~1]を見た。' +
      'そこに続く文章。'.repeat(40) + '\n\n[~1]: 造り花の説明。');
    const anchor = page.locator('.margin-anchor');
    const panel = page.locator('.margin-layer');
    const positions = () => anchor.evaluate(button => {
      const tail = button.closest('.note-unit')!.nextSibling!;
      const range = document.createRange();
      range.selectNodeContents(tail);
      const lines = Array.from(range.getClientRects()).filter(r => r.width > 0);
      return { scroll: scrollY, marker: button.getBoundingClientRect().top,
        same: lines[0].top, next: lines[1].top, nextEnd: lines[2].bottom };
    });
    const bottom = (await page.locator('.post-form-actions').boundingBox())!.y;
    for (const y of [64, 260, bottom - 45]) {
      await anchor.evaluate((el, y) => scrollBy(0, el.getBoundingClientRect().top - y), y);
      const before = await positions();
      await anchor.tap();
      await expect(panel).toBeVisible();
      const box = (await panel.boundingBox())!;
      const after = await positions();
      expect(Math.abs((after.same - after.marker) - (before.same - before.marker))).toBeLessThan(1);
      expect(after.next).toBeGreaterThanOrEqual(box.y + box.height);
      expect(after.nextEnd).toBeLessThanOrEqual(bottom + 1);
      expect(after.marker).toBeGreaterThan(45);
      if (y < 300) expect(Math.abs(after.scroll - before.scroll)).toBeLessThanOrEqual(1);
      else {
        expect(after.scroll).toBeGreaterThan(before.scroll);
        expect(bottom - after.nextEnd).toBeLessThan(18);
      }
      await panel.locator('.margin-close').tap();
      await expect(panel).toHaveCount(0);
      const closed = await positions();
      expect(Math.abs(closed.scroll - before.scroll)).toBeLessThanOrEqual(1);
      expect(Math.abs(closed.next - before.next)).toBeLessThanOrEqual(1);
    }
  });

  test('inline notes stay within a containing block and navigation highlights last one second', async ({ page }) => {
    const body = Array.from({ length: 5 }, (_, i) =>
      '駅の夜。'.repeat(50) + '\n｜樋口一葉《ひぐちいちよう》の｜水仙' + i + '[@]。｜出典' + i + '[^]。'
    ).join('\n\n') + '\n\n' + Array.from({ length: 5 }, (_, i) =>
      '[@水仙' + i + ']: 水仙の説明。\n[^出典' + i + ']: たけくらべ。'
    ).join('\n');
    await preview(page, body);
    page.once('dialog', d => d.accept());
    await page.getByRole('button', { name: '投稿する' }).click();
    await page.locator('.entry-title-link').filter({ hasText: '傍注のある作品' }).click();
    // Model a size container that also establishes a fixed positioning context.
    await page.locator('.has-margins').evaluate(el => { (el as HTMLElement).style.contain = 'layout'; });
    await expect(page.locator('ruby rt')).toHaveCount(5);
    const panel = page.locator('.margin-layer');
    for (const anchor of await page.locator('.margin-anchor').all()) {
      await anchor.evaluate(e => e.scrollIntoView({ block: 'center' }));
      await anchor.tap();
      await expect(panel).toBeVisible();
      await panel.evaluate(e => Promise.all(e.getAnimations().map(a => a.finished)));
      await expect(panel).toBeInViewport({ ratio: 0.99 });
      await expect(panel.locator('.margin-close')).toBeInViewport({ ratio: 1 });
      await expect(panel.locator('.note-text')).toHaveCSS('animation-duration', '1s');
      await panel.locator('.margin-close').tap();
      await expect(panel).toHaveCount(0);
      await expect(anchor).toBeInViewport();
    }
    await page.locator('.footnote-ref-link').first().tap();
    const note = page.locator('.footnote-list li').first();
    await expect(note).toBeInViewport();
    await expect(note).toHaveClass(/note-current/);
    await note.locator('.note-return-heading').tap();
    await expect(note).not.toHaveClass(/note-current/);
    const source = page.locator('.note-term').filter({ hasText: '出典' }).first();
    await expect(source).toBeInViewport();
    await expect(source).toHaveCSS('animation-duration', '1s');
    await expect(source).not.toHaveClass(/note-highlight/, { timeout: 2000 });
    await expect(source).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  });

  test('long tooltip stays inside the landscape viewport', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('bunsho_footnote_mode', 'tooltip'));
    await page.setViewportSize({ width: 667, height: 375 });
    await preview(page, '水仙[~1]。' + 'あ'.repeat(26) + '出典[^1]。\n\n[~1]: 花\n[^1]: ' + '長い説明。'.repeat(90));
    await page.locator('.footnote-ref-link').tap();
    await expect(page.locator('.footnote-tooltip')).toBeInViewport({ ratio: 0.99 });
    await expect(page.locator('.footnote-tooltip-body')).toHaveCSS('animation-duration', '1s');
    await page.getByRole('button', { name: '閉じる', exact: true }).tap();
    await expect(page.locator('.footnote-tooltip')).toHaveCount(0);
  });
});
