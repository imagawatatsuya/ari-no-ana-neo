import {expect,type Page} from 'playwright/test';

export const longFootnote='前の段落です。\n\n'.repeat(24)+'｜尾崎翠[^]を読む。\n\n'
  +'後の段落です。\n\n'.repeat(24)+'[^尾崎翠]: '+'作品集の編集とその後の経緯を記した長い説明です。'.repeat(24)+'末尾';

export async function checkFootnoteHit(page:Page) {
  const ref=page.locator('.footnote-ref-link').first();
  const tip=page.locator('.footnote-tooltip');
  await ref.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}));
  await ref.hover();
  await expect(tip).toBeVisible();
  // Perform a real hit test after placement, including the edges of the source.
  const unobstructed=()=>ref.evaluate(e=>{
    const r=e.getBoundingClientRect();
    const t=document.querySelector('.footnote-tooltip')?.getBoundingClientRect();
    return !!t && t.top>=0 && t.bottom<=innerHeight+1 &&
      (t.bottom<=r.top || t.top>=r.bottom) &&
      [.1,.5,.9].every(f=>e.contains(document.elementFromPoint(r.left+r.width*f,r.top+r.height/2)));
  });
  await expect.poll(unobstructed).toBe(true);
  await tip.hover();
  await tip.evaluate(el=>{el.scrollTop=el.scrollHeight});
  await expect.poll(()=>tip.evaluate(el=>el.scrollTop>0 && el.scrollHeight-el.clientHeight-el.scrollTop<2)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
  await ref.hover();
  await expect(tip).toBeVisible();
  await expect.poll(unobstructed).toBe(true);
  // Locator.click can retry until the hover popup closes. Keep the pointer still.
  await page.mouse.down();
  await page.mouse.up();
  const current=page.locator('.footnote-list li.note-current');
  await expect(current).toBeInViewport();
  await expect(tip).toHaveCount(0);
  await current.locator('.note-return-tail').click();
  await expect(ref).toBeFocused();
}
