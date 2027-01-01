import {checkFootnoteHit,longFootnote} from './footnote-hit';
import {checkMarginReturn,marginReturnSample} from './margin-return';
import { test, expect } from 'playwright/test';
import { readFileSync } from 'node:fs';

const samples: Record<string, string> = JSON.parse(readFileSync(new URL('./fixtures/fragment-samples.json', import.meta.url), 'utf8'));
for (const width of [1366, 375]) for (const [name, body] of Object.entries(samples)) {
  test(`番号から本文へ戻る ${name} ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto('/');
    await expect(page.locator('.entry-title-link').first()).toBeVisible();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]')?.length > 0);
    await page.evaluate(({ name, body }) => {
      const key = 'bunsho_novels_v2';
      const novels = JSON.parse(localStorage.getItem(key)!);
      novels.push({ ...novels[0], id: 'note-sample-' + name, title: name, body });
      localStorage.setItem(key, JSON.stringify(novels));
    }, { name, body });
    await page.goto('/read/note-sample-' + name);
    const foot = page.locator('.footnote-ref-link').first();
    await foot.evaluate(element => {
      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      scrollBy(0, -100);
    });
    const originalY = (await foot.boundingBox())!.y;
    await foot.focus();
    await foot.press('Enter');
    const item = page.locator('.footnote-list li').first();
    await expect(item).toHaveClass(/note-current/);
    await expect(item.locator('.note-return-heading')).toBeFocused();
    await expect(item.locator('.note-return-tail')).toHaveText('↩ 本文へ');
    const headingReturn = item.locator('.note-return-heading');
    await expect(headingReturn).toBeVisible();
    await expect(headingReturn).toContainText(await item.locator('.note-caption').innerText());
    await item.locator('.note-return-heading').click();
    await expect(foot).toBeFocused();
    expect(Math.abs((await foot.boundingBox())!.y - originalY)).toBeLessThanOrEqual(1);
    const margin = page.locator('.margin-anchor').first();
    await margin.evaluate(element => element.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const originalMarginY = (await margin.boundingBox())!.y;
    await margin.click();
    const panel = width > 1000 ? page.locator('.margin-rail aside').first() : page.locator('.margin-layer');
    await expect(panel).toBeVisible();
    const marginHeadingReturn = panel.locator('.note-return-heading');
    await expect(marginHeadingReturn).toBeVisible();
    await marginHeadingReturn.click();
    if (width <= 1000) await panel.waitFor({ state: 'detached' });
    await expect(margin).toBeFocused();
    expect(Math.abs((await margin.boundingBox())!.y - originalMarginY)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

for (const touch of [true,false]) test.describe(touch?'タッチ':'ポインター',()=>{
  test.use({hasTouch:touch});
  test('本文へを表示しても脚注の最終行が下がらない',async({page})=>{
    await page.goto('/');
    await expect(page.locator('.entry-title-link').first()).toBeVisible();
    await page.waitForFunction(()=>JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]')?.length > 0);
    await page.evaluate(()=>{
      const key='bunsho_novels_v2', novels=JSON.parse(localStorage.getItem(key)!);
      const body='｜西村賢太[^]。\n\n[^西村賢太]: 西村賢太は2007年に『暗渠の宿』で第29回野間文芸新人賞、2011年1月に「苦役列車」で第144回芥川賞（2010年下半期）を受賞。';
      novels.push({...novels[0],id:'note-spacing',title:'行送り',body});
      localStorage.setItem(key,JSON.stringify(novels));
    });
    await page.goto('/read/note-spacing');
    const ref=page.locator('.footnote-ref-link').first();
    await ref.press('Enter');
    const tail=page.locator('.footnote-list .note-return-tail');
    await expect(tail).toBeVisible();
    await page.evaluate(()=>document.fonts.ready);
    let sharedLine=false;
    for(const width of [320,375,390,430,768,1366]){
      await page.setViewportSize({width,height:667});
      const result=await tail.evaluate(button=>{
        const text=button.previousElementSibling!;
        const end=()=>{
          const range=document.createRange();
          range.selectNodeContents(text);
          const rects=range.getClientRects();
          return rects[rects.length-1].top-text.getBoundingClientRect().top;
        };
        const rect=button.getBoundingClientRect(),shown=end();
        const same=rect.top<text.getBoundingClientRect().bottom;
        button.style.display='none';
        const hidden=end();
        button.style.removeProperty('display');
        return {same,shift:Math.abs(shown-hidden),height:rect.height,overflow:document.documentElement.scrollWidth-innerWidth};
      });
      sharedLine ||= result.same;
      expect(result.shift, String(width)).toBeLessThanOrEqual(1);
      expect(result.overflow).toBeLessThanOrEqual(0);
      if(touch)expect(result.height).toBeGreaterThanOrEqual(44);
    }
    expect(sharedLine).toBe(true);
    if(touch)await tail.tap();else await tail.click();
    await expect(ref).toBeFocused();
  });
});

test('読書画面でも長い脚注を読んでから番号を押せる',async({page})=>{
  await page.setViewportSize({width:960,height:600});
  await page.goto('/');
  await page.waitForFunction(()=>JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]')?.length > 0);
  await page.evaluate(body=>{
    const key='bunsho_novels_v2', novels=JSON.parse(localStorage.getItem(key)!);
    novels.push({...novels[0],id:'note-hover',title:'脚注の確認',body});
    localStorage.setItem(key,JSON.stringify(novels));
  },longFootnote);
  await page.goto('/read/note-hover');
  await checkFootnoteHit(page);
});

test('傍注の復帰は参照元が見えないときだけ末尾に表示する',async({page})=>{
  await page.setViewportSize({width:1366,height:720});
  await page.addInitScript(body=>localStorage.setItem('bunsho_novels_v2',JSON.stringify([{
    id:'margin-return',title:'傍注の復帰試験',body,author:'合成',date:'2026-01-01',edition:1,comments:[],
  }])),marginReturnSample);
  await page.goto('/read/margin-return');
  await checkMarginReturn(page);
});
