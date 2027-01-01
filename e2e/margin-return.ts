import {expect, type Page, type Locator} from 'playwright/test';

export const marginReturnSample = '前の段落です。\n\n'.repeat(12) +
  '｜湯げ[@]を観察した。\n\n' + '中の段落です。\n\n'.repeat(12) +
  '｜長い傍注[@]を読む。\n\n' + '後の段落です。\n\n'.repeat(80) +
  '[@湯げ]: 空中に浮かぶ細かな水滴。\n[@長い傍注]: ' + '長い説明を記します。'.repeat(240);

const centerVisible = (anchor: Locator) => anchor.evaluate(el => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 &&
    el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
});

export async function checkMarginReturn(page: Page) {
  const anchors = page.locator('.margin-anchor');
  const notes = page.locator('.margin-rail aside');
  await expect(anchors).toHaveCount(2);
  await expect(notes).toHaveCount(2);

  // A short note beside its origin only needs its existing heading return.
  const short = anchors.first(), shortNote = notes.first();
  await short.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
  await short.press('Enter');
  await expect(shortNote).toHaveClass(/note-current/);
  await expect.poll(() => centerVisible(short)).toBe(true);
  await expect(shortNote.locator('.note-return-tail')).toBeHidden();
  const heading = shortNote.locator('.note-return-heading');
  await expect(heading).toBeVisible();
  await heading.press('Enter');
  await expect(short).toBeFocused();

  // Long note: while the marker remains visible, suppress the duplicate.
  const long = anchors.last(), longNote = notes.last();
  const tail = longNote.locator('.note-return-tail');
  await long.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
  const originalY = (await long.boundingBox())!.y;
  await long.press('Enter');
  await expect(longNote).toHaveClass(/note-current/);
  await expect.poll(() => centerVisible(long)).toBe(true);
  await expect(tail).toBeHidden();

  const end = longNote.locator('.note-text');
  await end.evaluate(el => el.scrollIntoView({block:'end',behavior:'instant'}));
  await expect.poll(() => centerVisible(long)).toBe(false);
  await expect(tail).toBeVisible();
  // Scrolling back without using the return hides the redundant control again.
  await long.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect.poll(() => centerVisible(long)).toBe(true);
  await expect(tail).toBeHidden();

  // Keep a focused return button available until the keyboard user uses it.
  await end.evaluate(el => el.scrollIntoView({block:'end',behavior:'instant'}));
  await expect(tail).toBeVisible();
  await tail.focus();
  await expect(tail).toBeFocused();
  await long.evaluate(el => el.scrollIntoView({block:'center',behavior:'instant'}));
  await expect.poll(() => centerVisible(long)).toBe(true);
  await expect(tail).toBeFocused();
  await expect(tail).toBeVisible();
  await tail.press('Enter');
  await expect(long).toBeFocused();
  await expect(tail).toBeHidden();
  await expect.poll(async () => Math.abs((await long.boundingBox())!.y - originalY)).toBeLessThanOrEqual(2);
}
