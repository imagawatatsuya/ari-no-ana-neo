import {test, expect, type Page, type Locator} from 'playwright/test';
import {longFootnote} from './footnote-hit';

async function openReader(page: Page, edition = 1, body = longFootnote) {
  await page.addInitScript(({body,edition}) => localStorage.setItem('bunsho_novels_v2', JSON.stringify([{
    id:'toolbar', title:'操作確認', body, author:'架空', date:'2026-01-01', edition, comments:[],
  }])), {body,edition});
  await page.goto('/read/toolbar');
  await expect(page.locator('.article-title')).toHaveText('操作確認');
  await page.evaluate(() => document.fonts.ready);
}

async function clearOfBar(target: Locator) {
  await expect.poll(() => target.evaluate(el => {
    const bar = document.querySelector('.reader-top-nav')!.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    return r.top >= bar.bottom - 1 && r.top < innerHeight &&
      el.contains(document.elementFromPoint(r.left+r.width/2,r.top+Math.min(10,r.height/2)));
  })).toBe(true);
}

for (const width of [320,375,390,1366,1413,1920]) test.describe('閲覧バー '+width,()=>{
  const mobile=width<500;
  test.use({viewport:{width,height:mobile?667:800},isMobile:mobile,hasTouch:mobile});
  test('一段の操作領域、設定から復帰、スクロール後に一覧へ戻る',async({page})=>{
    const edition=mobile?123:1;
    await openReader(page,edition);
    const bar=page.getByRole('navigation',{name:'作品の閲覧'});
    const back=bar.getByRole('link',{name:'戻る'});
    const setting=bar.getByRole('button',{name:'>>字下げ設定'});
    await expect(bar.getByRole('link',{name:`第${edition}版 · 版の履歴`})).toHaveAttribute('href',/toolbar\/history$/);
    const start=(await back.boundingBox())!;
    expect(start.width).toBeGreaterThanOrEqual(mobile?44:72);
    expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(48);
    const controls=bar.locator('a,button');
    await expect(controls).toHaveCount(5);
    for(const control of await controls.all()){
      const rect=(await control.boundingBox())!;
      expect(Math.min(rect.width,rect.height)).toBeGreaterThanOrEqual(44);
      expect(rect.x).toBeGreaterThanOrEqual(0);
      expect(rect.x+rect.width).toBeLessThanOrEqual(width);
    }
    await expect(bar).not.toHaveAttribute('data-scrolled','');
    await page.evaluate(()=>scrollTo(0,920));
    await expect(bar).toHaveAttribute('data-scrolled','');
    expect(await back.boundingBox()).toEqual(start);
    if(mobile) await setting.tap(); else await setting.click();
    const dialog=page.getByRole('dialog',{name:'設定 / ヘルプ'});
    await expect(dialog.getByRole('radio',{name:'投稿者設定に従う'})).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(setting).toBeFocused();
    expect(await page.evaluate(()=>scrollY)).toBe(920);
    if(mobile) await back.tap();
    else {
      const x=start.x+start.width/2,y=start.y+start.height/2;
      const s=(await setting.boundingBox())!;
      expect(Math.hypot(width/2-x,400-y)).toBeLessThan(450);
      expect(Math.abs(s.x+s.width/2-x)).toBeLessThan(300);
      await page.mouse.move(width/2,400);
      await page.mouse.click(x,y);
    }
    await expect(page).toHaveURL(/\/$/);
    await expect(bar).toHaveCount(0);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.style.getPropertyValue('--reader-bar-height'))).toBe('');
  });
});

test('長い脚注、本文への復帰としおりの再開がバーに隠れない',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await openReader(page);
  const ref=page.locator('.footnote-ref-link').first();
  await ref.evaluate(el=>el.scrollIntoView({block:'center'}));
  await ref.hover();
  await clearOfBar(page.locator('.footnote-tooltip'));
  await page.keyboard.press('Escape');
  await ref.focus();
  await ref.press('Enter');
  const heading=page.locator('.footnote-list .note-return-heading').first();
  await expect(heading).toBeFocused();
  await clearOfBar(heading);
  await heading.click();
  await expect(ref).toBeFocused();
  await clearOfBar(ref);
  const back=page.locator('.reader-top-nav .back-link');
  const start=await back.boundingBox();
  await page.getByRole('button',{name:'断片読み',exact:true}).click();
  const mark=page.locator('.reader-fragment-bookmark').nth(12);
  const index=await mark.getAttribute('data-fragment-index');
  await mark.click();
  const resume=page.locator('.reader-resume-bookmark');
  await expect(resume).toBeVisible();
  expect(await back.boundingBox()).toEqual(start);
  await page.getByRole('button',{name:'全文',exact:true}).click();
  await resume.click();
  const fragment=page.locator('#reader-fragment-'+index);
  await expect(fragment).toBeFocused();
  await expect.poll(()=>fragment.evaluate(el=>Math.round(el.getBoundingClientRect().top))).toBeLessThan(100);
  await clearOfBar(fragment);
  await page.locator('.reader-end .back-link').click();
  await expect(page).toHaveURL(/\/$/);
});

test('しおりなしの低い画面でも拡大時に本文を読めて全操作に届く',async({page})=>{
  await page.setViewportSize({width:320,height:256});
  await openReader(page,123);
  await page.addStyleTag({content:'html {font-size:48px!important} body {letter-spacing:3px}'});
  const bar=page.locator('.reader-top-nav');
  await expect(page.locator('.reader-bookmark-dock')).toHaveCount(0);
  await expect.poll(async()=> (await bar.boundingBox())!.height).toBeLessThanOrEqual(90);
  for(const control of await bar.locator('a,button').all()){
    await control.focus();
    await expect.poll(()=>control.evaluate(el=>{
      const r=el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
    })).toBe(true);
  }
  const article=page.locator('.article-body').first();
  await article.evaluate(el=>el.scrollIntoView({block:'start'}));
  await clearOfBar(article);
});

test('文字を拡大したときも操作と本文が重ならない',async({page})=>{
  await page.setViewportSize({width:320,height:568});
  await openReader(page);
  for(const size of [32, 36, 40, 48]){
    await page.addStyleTag({content:`html {font-size: ${size}px!important}`});
    for(const spacing of [0, 2, 3]){
      await page.addStyleTag({content:`body {letter-spacing: ${spacing}px}`});
      await expect.poll(()=>page.evaluate(()=>{
        const nav=document.querySelector('.reader-top-nav')!;
        const bar=nav.getBoundingClientRect();
        const root=document.documentElement;
        return {
          overflow:root.scrollWidth<=innerWidth ? [] : [...document.querySelectorAll('*')]
            .filter(el=>el.getBoundingClientRect().right>innerWidth || (el.clientWidth>0 && el.scrollWidth>el.clientWidth+1 && getComputedStyle(el).overflowX==='visible'))
            .map(el=>el.tagName+'.'+el.className).slice(0,30),
          fits:root.scrollWidth<=innerWidth,
          controlsFit:nav.scrollWidth<=nav.clientWidth && [...nav.querySelectorAll('a,button')].every(el=>{
            const r=el.getBoundingClientRect();
            return r.left>=0 && r.right<=innerWidth && r.width>=44 && r.height>=44;
          }),
          titleVisible:document.querySelector('.article-title')!.getBoundingClientRect().top>=bar.bottom,
          scrollInset:parseFloat(getComputedStyle(root).scrollPaddingTop)>=bar.bottom,
          historyFits:document.querySelector('main .edition-link:not(nav *)')!.getBoundingClientRect().width<=document.querySelector('main')!.clientWidth,
        };
      }),{message:`font ${size}px, letter spacing ${spacing}px`}).toEqual({overflow:[],fits:true,controlsFit:true,titleVisible:true,scrollInset:true,historyFits:true});
    }
  }
});


test('しおりの再開がPCの一段バー・スマホ下端で追従し、長い傍注を覆わない',async({page})=>{
  await page.setViewportSize({width:1366,height:800});
  await page.emulateMedia({reducedMotion:'reduce'});
  const body=longFootnote.replace('｜尾崎翠[^]を読む。','｜尾崎翠[^]を読む。｜湯げ[@]を観察した。')+
    '\n[@湯げ]: '+'長い傍注の説明です。'.repeat(200)+'末尾まで読める。';
  await openReader(page,123,body);
  const bar=page.locator('.reader-top-nav');
  const dock=page.locator('.reader-bookmark-dock');
  const resume=page.locator('.reader-resume-bookmark');
  await expect(resume).toHaveCount(0);
  await page.getByRole('button',{name:'断片読み',exact:true}).click();
  const mark=page.locator('.reader-fragment-bookmark').nth(12);
  const index=await mark.getAttribute('data-fragment-index');
  await mark.click();
  await expect(resume).toHaveCount(1);
  const desktop=(await resume.boundingBox())!;
  const top=(await bar.boundingBox())!;
  expect(desktop.y).toBeGreaterThanOrEqual(top.y);
  expect(desktop.y+desktop.height).toBeLessThanOrEqual(top.y+top.height);
  expect(top.height).toBeLessThanOrEqual(48);
  await page.evaluate(()=>scrollTo(0,1000));
  expect(await resume.boundingBox()).toEqual(desktop);
  await resume.focus();
  await page.setViewportSize({width:375,height:667});
  await expect(resume).toBeFocused();
  await expect.poll(()=>dock.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return {fixed:getComputedStyle(el).position==='fixed',bottom:Math.round(r.bottom),
      reserved:parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom)>=r.height-1};
  })).toEqual({fixed:true,bottom:667,reserved:true});
  const mobile=(await resume.boundingBox())!;
  expect(mobile.height).toBeGreaterThanOrEqual(44);
  expect(Math.abs(mobile.x+mobile.width/2-187.5)).toBeLessThan(2);
  expect((await bar.boundingBox())!.height).toBeLessThanOrEqual(48);
  await page.evaluate(()=>scrollTo(0,2000));
  expect(await resume.boundingBox()).toEqual(mobile);
  await resume.press('Enter');
  const fragment=page.locator('#reader-fragment-'+index);
  await expect(fragment).toBeFocused();
  await clearOfBar(fragment);

  const anchor=page.locator('.margin-anchor').first();
  await anchor.evaluate(el=>el.scrollIntoView({block:'end',behavior:'instant'}));
  await anchor.click();
  const note=page.locator('.margin-layer');
  await expect(note).toBeVisible();
  await expect.poll(()=>note.evaluate(el=>{
    const r=el.getBoundingClientRect(), d=document.querySelector('.reader-bookmark-dock')!.getBoundingClientRect();
    return r.top>=document.querySelector('.reader-top-nav')!.getBoundingClientRect().bottom-1 && r.bottom<=d.top+1;
  })).toBe(true);
  await note.evaluate(el=>{el.scrollTop=el.scrollHeight});
  await expect.poll(()=>note.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2);
  await expect(note).toContainText('末尾まで読める。');
  await note.locator('.margin-close').click();
  await expect(note).toHaveCount(0);
  await expect(anchor).toBeFocused();
  const footnote=page.locator('.footnote-ref-link').first();
  await footnote.evaluate(el=>el.scrollIntoView({block:'end',behavior:'instant'}));
  await footnote.hover();
  const tip=page.locator('.footnote-tooltip');
  await expect(tip).toBeVisible();
  await expect.poll(()=>tip.evaluate(el=>el.getBoundingClientRect().bottom<=
    document.querySelector('.reader-bookmark-dock')!.getBoundingClientRect().top)).toBe(true);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:320,height:667});
  await page.addStyleTag({content:'html{font-size:32px!important}'});
  await expect.poll(()=>resume.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return r.left>=0&&r.right<=innerWidth&&r.height>=44&&document.documentElement.scrollWidth<=innerWidth;
  })).toBe(true);
  await page.setViewportSize({width:320,height:568});
  await page.addStyleTag({content:'html{font-size:48px!important}body{letter-spacing:3px}'});
  await anchor.evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await anchor.click();
  await expect(note).toBeVisible();
  await expect.poll(()=>note.evaluate(el=>{
    const r=el.getBoundingClientRect(), d=document.querySelector('.reader-bookmark-dock')!.getBoundingClientRect();
    return r.top>=document.querySelector('.reader-top-nav')!.getBoundingClientRect().bottom-1 && r.bottom<=d.top+1 && r.height>48;
  })).toBe(true);
  await note.evaluate(el=>el.scrollTop=el.scrollHeight);
  await expect.poll(()=>note.evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop)).toBeLessThan(2);
  await page.keyboard.press('Escape');
  await expect(note).toHaveCount(0);
  await page.setViewportSize({width:1366,height:800});
  await expect.poll(()=>dock.evaluate(el=>getComputedStyle(el).position)).not.toBe('fixed');
  await resume.click();
  await expect(fragment).toBeFocused();
  await mark.click();
  await expect(resume).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>document.documentElement.style.getPropertyValue('--reader-resume-height'))).toBe('');
  await bar.getByRole('link',{name:'戻る'}).click();
  await expect(page).toHaveURL(/\/$/);
});
