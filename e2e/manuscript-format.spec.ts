import {checkFootnoteHit,longFootnote} from './footnote-hit';
import { test, expect } from 'playwright/test';

test('PC 脚注をホバーし、説明へ移動しても読み続けられる', async ({ page }) => {
  await page.goto('/post');
  await page.getByRole('textbox', { name: '本文', exact: true }).fill('｜注[^]です。\n\n[^注]: 脚注の説明です。');
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  const ref = page.locator('.footnote-ref-link');
  await ref.hover();
  const tip = page.locator('.footnote-tooltip');
  await expect(tip).toBeVisible();
  await tip.hover();
  await expect(tip).toContainText('脚注の説明です。');
  await page.keyboard.press('Escape');
  await expect(tip).toHaveCount(0);
});

test('書式を付けた原稿を表示し、校正位置に戻れる', async ({ page }) => {
  await page.goto('/post');
  const area = page.getByRole('textbox', { name: '本文', exact: true });
  const source = '［＃ari:組版V1］\n［＃大見出し］第一章［＃大見出し終わり］\n\n［＃ari:引用］\n［＃傍点］重要［＃傍点終わり］な文章。\n［＃ari:引用終わり］';
  await area.fill(source);
  await page.getByRole('tab', { name: 'プレビュー' }).click();
  await expect(page.locator('.manuscript-heading')).toHaveText('第一章');
  await expect(page.locator('.manuscript-引用')).toContainText('重要な文章。');
  await page.locator('.manuscript-傍点').dblclick();
  await expect(area).toBeFocused();
  expect(await area.evaluate((box: HTMLTextAreaElement) => {
    const start = box.value.indexOf('重要');
    return box.selectionStart >= start && box.selectionStart < start + 2;
  })).toBe(true);
});

for (const margins of [false, true]) test('長い見出しと注記を版面に収める 傍注 ' + margins, async ({page}) => {
  await page.goto('/post');
  const heading = '第2部　歴史的な先例は何を教えているか';
  const token = 'A1234'.repeat(16);
  const body = [
    '［＃ari:組版V1］', '［＃大見出し］' + heading + '［＃大見出し終わり］',
    '［＃中見出し］' + token + '［＃中見出し終わり］',
    'https://example.org/' + token, token + '｜資料《しりょう》[^]。' + (margins ? '｜余白[@]。' : ''),
    '', '[^資料]: 参考資料。', ...(margins ? ['[@余白]: 注釈。'] : [])
  ].join('\n');
  await page.getByRole('textbox', {name:'本文',exact:true}).fill(body);
  await page.getByRole('tab', {name:'プレビュー'}).click();
  const table = page.locator('.article-table');
  await expect(table.locator('.manuscript-heading')).toHaveText([heading, token]);
  await expect(table.locator('ruby rt')).toHaveText('しりょう');
  await expect(table.locator('.margin-anchor')).toHaveCount(margins ? 1 : 0);
  for (const width of [320,375,390,430,667,1366]) {
    await page.setViewportSize({width,height:width===667 ? 375 : 667});
    await expect.poll(()=>table.evaluate(async t=>{
      await document.fonts.ready;
      // WebKit includes hanging punctuation advances in table.scrollWidth.
      // Check actual text fragments against the table, including the cell gutters.
      const box = t.getBoundingClientRect();
      const walker = document.createTreeWalker(t, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let overflow = 0;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        // A hanging stop may extend into the outer gutter, never beyond the viewport.
        const stop = /^[。、]$/.test(node.textContent ?? '');
        range.selectNodeContents(node);
        for (const rect of range.getClientRects()) {
          if (rect.width) overflow = Math.max(overflow, box.left - rect.left, rect.right - (stop ? innerWidth : box.right));
        }
      }
      return Math.max(document.documentElement.scrollWidth - innerWidth,
        box.width - t.parentElement!.clientWidth, overflow);
    }),{message:'width '+width}).toBeLessThanOrEqual(1);
  }
});

test('長いダッシュとルビでも版面と対応関係を保つ', async ({page})=>{
  await page.goto('/post');
  const area=page.getByLabel('本文',{exact:true});
  const source='日0123456789年。——と―――。\n'+'―'.repeat(45)+'\n｜'+'資料'.repeat(24)+'《しりょう》\n｜資料《'+'しりょう'.repeat(24)+'》\n｜雲《くも》[^]。\n\n[^雲]: 注。';
  await area.fill(source);
  await page.getByRole('tab',{name:'プレビュー'}).click();
  const table=page.locator('.article-table');
  await expect(table.locator('ruby')).toHaveCount(3);
  await expect(table.locator('.article-body')).toHaveCSS('font-variant-numeric','lining-nums');
  for(const width of [375,320,390,430,667,768,1366,1920]){
    await page.setViewportSize({width,height:667});
    await expect.poll(()=>page.evaluate(async()=>{
      await document.fonts.ready;
      return document.documentElement.scrollWidth-innerWidth;
    })).toBeLessThanOrEqual(0);
    await expect(table.locator('.novel-dash-run').first()).toHaveCSS('white-space','nowrap');
    await expect(table.locator('.note-unit ruby rt')).toHaveText('くも');
    if(width===375)await expect(table.locator('.wrap-dash')).toHaveCount(1);
  }
  await page.getByRole('tab').first().click();
  await expect(area).toHaveValue(source);
});

test('空白表示は選択・改行・入力・コピー元を変更しない',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.goto('/post');
  const box=page.getByLabel('本文',{exact:true});
  const source='　字  間\t例  \n\n　\n末尾';
  await box.fill(source);
  const height=await box.evaluate(e=>e.scrollHeight);
  const toggle=page.getByRole('button',{name:/空白を表示/});
  await toggle.press('Space');
  const marks=page.locator('.space-mark');
  await expect(marks).toHaveCount(10);
  await expect(page.locator('.space-mark.break')).toHaveCount(3);
  await expect(page.locator('.space-mark.tab')).toHaveCount(1);
  await expect(page.locator('.manuscript-overlay')).toHaveAttribute('aria-hidden','true');
  await page.getByLabel('空白の表示オプション').click();
  await page.getByLabel('大きく濃く').check();
  await page.getByLabel('表示範囲').selectOption('check');
  await expect(marks).toHaveCount(6);
  await page.getByLabel('表示範囲').selectOption('selection');
  await box.focus();
  await box.press('Control+Home');
  await box.press('Shift+ArrowRight');
  await expect(marks).toHaveCount(1);
  await page.getByText('現在行の空白を確認').press('Enter');
  await expect(page.locator('.space-tools [role=status]')).toContainText('1行目。全角空白1個');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('空白の表示オプション')).toBeFocused();
  await expect(box).toHaveValue(source);
  expect(await box.evaluate(e=>e.scrollHeight)).toBe(height);
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await expect(page.locator('.article-table .space-mark')).toHaveCount(0);
  await page.getByRole('tab').first().click();
  await expect(box).toHaveValue(source);
});

test('標準は字下げと空行を抑え、英単語間も表示する',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.goto('/post');
  const box=page.getByLabel('本文',{exact:true});
  const value='　雨の日　A book  B。\n\n　　日 本・… \n　\n末尾';
  await box.fill(value);
  await page.getByRole('button',{name:'空白を表示'}).click();
  await expect(page.locator('.quiet.full')).toHaveCount(1);
  await expect(page.locator('.quiet.break')).toHaveCount(1);
  await expect(page.locator('.space-mark.half')).toHaveCount(5);
  await expect(page.locator('.space-mark.full')).toHaveCount(5);
  const shape=async(kind:string)=>page.evaluate(kind=>{
    // Read the current marker and its style in one task: redraws replace the nodes.
    const el=document.querySelector('.space-mark.'+kind)!;
    const c=getComputedStyle(el,'::after');
    return [c.borderTopWidth,c.borderBottomWidth,c.width,c.height];
  },kind);
  const square=await shape('full');
  expect(square.slice(0,2)).toEqual(['1px','1px']);
  expect(square[2]).toBe(square[3]);
  const tray=await shape('half');
  expect(tray.slice(0,2)).toEqual(['0px','1px']);
  await page.getByLabel('空白の表示オプション').click();
  await page.getByLabel('表示範囲').selectOption('all');
  await expect(page.locator('.space-mark.half')).toHaveCount(5);
  await expect(page.locator('.space-mark.quiet')).toHaveCount(0);
  await page.getByLabel('大きく濃く').check();
  expect(parseFloat((await shape('half'))[3])).toBeGreaterThan(parseFloat(tray[3]));
  const slider=page.getByRole('slider',{name:'記号の透明度'});
  const layer=page.locator('.space-marks');
  await expect(layer).toHaveCSS('opacity','0.8');
  await page.getByLabel('大きく濃く').uncheck();
  await expect(layer).toHaveCSS('opacity','0.35');
  await slider.press('ArrowRight');
  await expect(layer).toHaveCSS('opacity','0.34');
  await slider.press('Home');
  await expect(slider).toHaveValue('0');
  await slider.press('End');
  await expect(slider).toHaveValue('99');
  await expect(layer).toHaveCSS('opacity','0.01');
  await page.getByRole('button',{name:'透明度を戻す'}).click();
  await expect(layer).toHaveCSS('opacity','0.35');
  await expect(box).toHaveValue(value);
});

test('表示の独立性、入力保護、空白の集計を検証する',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await page.goto('/post');
  const box=page.getByLabel('本文',{exact:true});
  for(const input of await page.locator('.form-table input[type=text],.form-table textarea').all()){
    await expect(input).toHaveAttribute('spellcheck','false');
    await expect(input).toHaveAttribute('autocorrect','off');
    await expect(input).toHaveAttribute('autocapitalize','none');
  }
  await box.fill('一 行目\n二行目');
  await page.getByLabel('空白の表示オプション').click();
  const slider=page.getByRole('slider',{name:'記号の透明度'});
  const strong=page.getByLabel('大きく濃く');
  const inc=page.getByRole('button',{name:'透明度を1%上げる'});
  await inc.press('Enter');
  await expect(inc).toBeFocused();
  await expect(slider).toHaveValue('66');
  await strong.check();
  await expect(slider).toHaveValue('20');
  await page.getByRole('button',{name:'透明度を1%下げる'}).click();
  await expect(slider).toHaveValue('19');
  await strong.uncheck();
  await expect(slider).toHaveValue('66');
  await strong.check();
  await expect(slider).toHaveValue('19');
  await expect(page.locator('.mark-sample')).not.toContainText('一 行目');
  const report=page.locator('.space-tools [role=status]');
  const describe=page.getByText('現在行の空白を確認');
  await box.press('Control+Home');
  await describe.click();
  await expect(report).toContainText('1行目');
  await box.press('ArrowRight');
  await expect(report).toContainText('1行目');
  await box.press('ArrowDown');
  await expect(report).toBeEmpty();
  await describe.click();
  await expect(report).toContainText('2行目');
  await box.fill('変更');
  await expect(report).toBeEmpty();
  await page.reload();
  await page.getByLabel('空白の表示オプション').click();
  await expect(slider).toHaveValue('19');
  await strong.uncheck();
  await expect(slider).toHaveValue('66');
});

for(const [width,height] of [[960,600],[667,375],[1366,768]])test('長い脚注を読んでから番号を押せる '+width,async({page})=>{
  await page.setViewportSize({width,height});
  await page.goto('/post');
  await page.getByLabel('タイトル',{exact:true}).fill('脚注の確認');
  await page.getByLabel('本文',{exact:true}).fill(longFootnote);
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await checkFootnoteHit(page);
});
