import {checkFootnoteHit,longFootnote} from './footnote-hit';
import {checkMarginReturn,marginReturnSample} from './margin-return';
import {checkEarlyReturn} from './early-note-return';
import { expect, test, webkit, type Page } from 'playwright/test';
import {emptyDraft,sealManaged} from '../lib/adminDraftCrypto';
import { resolve, sep } from 'node:path';
import { readFileSync } from 'node:fs';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createCanvas } from '@napi-rs/canvas';

const samples: Record<string,string> = JSON.parse(readFileSync(new URL('./fixtures/fragment-samples.json', import.meta.url), 'utf8'));

// Collect rendered text fragments, excluding only the private editing affordances.
async function geometry(page: Page) {
  await page.locator('.article-table .footnote-list').waitFor();
  return page.locator('.article-table').evaluate(async table=>{
    await document.fonts.ready;
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const origin=table.getBoundingClientRect();
    const walker=document.createTreeWalker(table,NodeFilter.SHOW_TEXT);
    const result:string[]=[];
    for(let node=walker.nextNode();node;node=walker.nextNode()){
      if(node.parentElement?.closest('.note-edit-control,.annotation-warnings'))continue;
      const range=document.createRange();
      range.selectNodeContents(node);
      for(const r of range.getClientRects())if(r.width>0)
        result.push([r.x-origin.x,r.y-origin.y,r.width,r.height].map(v=>Math.round(v*10)).join(','));
    }
    return result;
  });
}

for(const [sample,story] of Object.entries(samples)) for(const width of [390,1366]) test.describe('校正版面 '+sample+' '+width,()=>{
  test.use({hasTouch:width===390,isMobile:width===390,colorScheme:sample==='article'?'dark':'light'});
  for (const mode of (process.env.ARI_EDITOR_OUT?['standalone']:['draft','linked'])) test((mode==='standalone'?'単体エディタ':mode==='linked'?'掲載記事':'下書き')+'と公開記事の折り返し・校正復帰',async({page,context})=>{
    test.setTimeout(60000);
    const mobile=width===390;
    await page.setViewportSize({width,height:850});
    const reader=await context.newPage();
    const title=sample==='article'?'一枚の観測':'十二人目のあとで';
    await reader.goto('http://127.0.0.1:5179/');
    await expect(reader.locator('.entry-title-link').first()).toBeVisible();
    await reader.waitForFunction(()=>JSON.parse(localStorage.getItem('bunsho_novels_v2') || '[]')?.length > 0);
    await reader.evaluate(({title,story})=>{
      const key='bunsho_novels_v2';
      const novels=JSON.parse(localStorage.getItem(key)!);
      novels.push({...novels[0],id:'proof-sample',title,body:story,description:'',authorIndentMode:'none'});
      localStorage.setItem(key,JSON.stringify(novels));
    },{title,story});
    await reader.goto('http://127.0.0.1:5179/read/proof-sample');
    const linked=mode==='linked';
    const standalone=mode==='standalone';
    const unexpected=standalone?await openStandalone(page,title,story):[];
    if(!standalone) await openProof(page,title,linked?story:undefined);
    const body=page.locator(standalone?'textarea[aria-label="本文"]':linked?'#admin-edit-body':'.admin-drafts textarea[aria-label="本文"]');
    if(standalone) {
      await expect(page.locator('.writing .proof-panel')).toBeVisible({visible:!mobile});
      await expect(page.locator('.commands')).toBeInViewport();
      if(!mobile){
        await page.getByRole('button',{name:'左右分割'}).click();
        await expect(page.locator('.writing .proof-panel')).toBeHidden();
      }
    }
    if(linked || standalone) await expect(body).toHaveValue(story);
    else await body.fill(story);
    await page.getByRole('button',{name:'プレビュー',exact:true}).click();
    const select=page.getByLabel('プレビューの版面');
    const compare=async(w:number)=>{
      await reader.setViewportSize({width:w,height:850});
      const a=await geometry(reader),b=await geometry(page);
      const first=a.findIndex((r,i)=>r!==b[i]);
      if(process.env.ARI_SHOTS)console.log(width,w,a.length,b.length,first,a[first],b[first]);
      expect(a.length).toBeGreaterThan(30);
      expect.soft([b.length,first]).toEqual([a.length,-1]);
      if(process.env.ARI_SHOTS){
        await page.screenshot({path:process.env.ARI_SHOTS+'/draft-'+sample+'-'+width+'-'+w+'.png'});
      }
      expect.soft(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    };
    await compare(width);
    await select.selectOption(mobile?'phone':'desktop');
    await compare(width);
    await select.selectOption(mobile?'desktop':'phone');
    await compare(mobile?1366:390);
    await select.selectOption('auto');
    await geometry(page); // Wait for fonts and the responsive preview to settle.
    const last=page.locator('.article-paragraphs p').filter({hasText:/.{12}/}).last();
    await last.evaluate(el=>el.scrollIntoView({block:'center'}));
    const lastText=(await last.textContent())!.slice(-8);
    const rect=(await last.boundingBox())!;
    // Hit real text even if the final line is short in the installed font.
    const hit=await last.evaluate(el=>{
      const node=el.lastChild!;
      const range=document.createRange();
      range.selectNodeContents(node);
      const r=Array.from(range.getClientRects()).filter(r=>r.width>0).sort((a,b)=>b.width-a.width)[0];
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    });
    if(mobile)for(let i=0;i<2;i++)await page.touchscreen.tap(hit.x,hit.y);
    else await page.mouse.dblclick(hit.x,hit.y);
    await expect(body).toBeFocused();
    expect(story).toContain(lastText);
    const offset=await body.evaluate(el=>(el as HTMLTextAreaElement).selectionStart);
    expect(offset).toBeGreaterThan(story.lastIndexOf('\n\n',story.indexOf(lastText)-1));
    await body.press('X');
    const near=page.locator('.nearby-preview');
    if(mobile)await near.tap();else await near.click();
    await expect(last).toContainText('X');
    await expect(last).toBeInViewport();
    if(process.env.ARI_SHOTS){
      await page.waitForTimeout(350);
      console.log('return',sample,width,Math.round((await last.boundingBox())!.y-rect.y));
      await page.screenshot({path:process.env.ARI_SHOTS+'/return-'+sample+'-'+width+'.png'});
    }
    await expect(select).toHaveValue('auto');
    await page.locator('.footnote-list .note-edit-control').first().click();
    await expect(body).toBeFocused();
    await body.press('Y');
    await near.click();
    await expect(page.locator('.footnote-list')).toContainText('Y');
    await expect(page.locator('.footnote-list')).toBeInViewport();
    const anchor=page.locator('.margin-anchor').first();
    await anchor.evaluate(el=>el.scrollIntoView({block:'center'}));
    const note=page.locator(mobile?'.margin-layer':'.margin-rail aside').first();
    if(mobile)await anchor.tap();
    await expect(note).toBeVisible();
    await note.locator('.note-edit-control').click();
    await expect(body).toBeFocused();
    await body.press('Z');
    await near.click();
    await expect(note.locator('.note-text')).toContainText('Z');
    await expect.poll(()=>note.evaluate(el=>el.getBoundingClientRect().left)).toBeGreaterThanOrEqual(0);
    await expect(note).toBeInViewport();
    if(process.env.ARI_SHOTS)await page.screenshot({path:process.env.ARI_SHOTS+'/margin-'+sample+'-'+width+'.png'});
    if(standalone){
      await expect.poll(()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ari_preview_editor_draft_v2')!).content.includes('Z'))).toBe(true);
      await page.reload();
      await expect(body).toHaveValue(/X/);
      await expect(body).toHaveValue(/Y/);
      await expect(body).toHaveValue(/Z/);
      expect(unexpected).toEqual([]);
    }
    await reader.close();
  });
});

test('掲載記事の取得失敗時は下書きで代用せず一覧から再試行できる',async({page})=>{
  await openProof(page,'掲載版',samples.story,true);
  await expect(page.getByRole('alert').filter({hasText:'一覧を再取得'})).toBeVisible();
  await expect(page.locator('#admin-edit-body')).toHaveCount(0);
  await page.getByRole('button',{name:'掲載版 を編集'}).click();
  await expect(page.locator('#admin-edit-body')).toHaveValue(samples.story);
});

async function openProof(page:Page,title:string,article?:string,failFirst=false){
  let failDetail=failFirst;
  const owner='00000000-0000-0000-0000-000000000001';
  const sourceId=crypto.randomUUID();
  const seal=(value:unknown,kind:string)=>sealManaged(value,'a'.repeat(64),JSON.stringify(['ari-draft-v1',owner,sourceId,kind]));
  const source=article && {id:sourceId,label:await seal('公開元テスト','label'),revision:1,publishedId:'n1',updatedAt:new Date().toISOString()};
  let check='';
  page.on('dialog', d => d.accept());
  await page.context().route('http://127.0.0.1:54329/**', async route => {
    const url = new URL(route.request().url());
    if(url.pathname.endsWith('/rpc/admin_manuscript_key'))return route.fulfill({json:'a'.repeat(64)});
    const method = route.request().method();
    const id = '00000000-0000-0000-0000-000000000001';
    if (url.pathname.endsWith('/token')) {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = [btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), btoa(JSON.stringify({ sub: id, exp, role: 'authenticated' })), 'test-signature'].join('.');
      await route.fulfill({ json: { access_token: token, refresh_token: 'test-refresh', expires_in: 3600, token_type: 'bearer', user: { id, email: 'admin@example.test', aud: 'authenticated', role: 'authenticated' } } });
    } else if (url.pathname.endsWith('/admin_users')) {
      await route.fulfill({ json: { user_id: id } });
    } else if (article && url.pathname.endsWith('/rpc/admin_article_page')) {
      if(failDetail && route.request().postDataJSON().requested){
        failDetail=false;
        return route.fulfill({status:403,json:{}});
      }
      await route.fulfill({json:{total:1,items:[{id:'n1',title,author:'合成作者',body:article,revision:1,
        author_indent_mode:'none',date:'2026-01-01',is_hidden:false,is_ryuseigai:false,comment_count:0}]}});
    } else if (url.pathname.endsWith('/rpc/admin_draft_action') && method === 'POST') {
      const a = route.request().postDataJSON();
      const reply = (json: unknown) => route.fulfill({ json });
      if(a.action==='key_register')check=a.encrypted_body;
      if(a.action==='key_register'||a.action==='key_check')return reply(check?{ciphertext:check}:null);
      if(a.action==='list')return reply(source?[source]:[]);
      if(source && a.action==='get')return reply({...source,body:await seal({...emptyDraft(),title:'公開元テスト',author:'合成作者',body:'旧版の非公開部分'},'body')});
      if(source)throw Error('Unexpected source mutation');
      if(a.action==='create'||a.action==='autosave'){
        expect(JSON.stringify(a)).not.toContain(title);
        return reply({id:a.draft_id,revision:(a.expected_revision??0)+1});
      }
      throw Error('Unexpected draft operation');
    } else await route.fulfill({json:[]});
  });
  await page.goto('/admin');
  await page.locator('input[type=email]').fill('admin@example.test');
  await page.locator('input[type=password]').fill('test-password');
  await page.getByRole('button',{name:'ログイン'}).click();
  if(article){
    await page.locator('.private-index button').filter({hasText:'公開元テスト'}).click();
    await expect(page.getByRole('button',{name:'公開する',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'掲載記事を編集'}).click();
    if(!failFirst) await expect(page.getByLabel('タイトル',{exact:true})).toHaveValue(title);
    return;
  }
  await page.getByRole('button',{name:'＋ 新しい原稿'}).click();
  await expect(page.getByRole('button',{name:'下書き保存',exact:true})).toBeEnabled();
  await page.getByLabel('タイトル',{exact:true}).fill(title);
  await page.getByLabel('作者名',{exact:true}).fill('合成作者');
}

// The pinned comparison build predates the standalone notification change.
if (!process.env.ARI_EDITOR_OUT || process.env.ARI_EDITOR_FEEDBACK) {
  test(process.env.ARI_EDITOR_OUT?'単体エディタ 連続入力の保存通知':'一般投稿 連続入力の保存通知',async({page})=>{
    const standalone=!!process.env.ARI_EDITOR_OUT;
    await page.setViewportSize({width:375,height:667});
    if(standalone) await openStandalone(page,'合成原稿','',true);
    else await page.goto('/post');
    const input=page.locator(standalone?'textarea[aria-label="本文"]':'textarea[maxlength="100000"]');
    if(standalone) await page.getByRole('button',{name:'白紙から始める'}).click();
    await expect(input).toHaveValue('');
    const label=page.locator(standalone?'.save-label':'.draft-storage > span').first();
    await label.evaluate(el=>{
      const history:string[]=[];
      Object.assign(window,{saveHistory:history});
      new MutationObserver(()=>{
        const value=el.textContent??'';
        if(history[history.length-1]!==value)history.push(value);
      }).observe(el,{subtree:true,childList:true,characterData:true});
    });
    await input.pressSequentially('abcdef',{delay:160});
    await expect(label).toContainText('保存済み');
    const changes=await page.evaluate(()=>(window as Window & {saveHistory?:string[]}).saveHistory!);
    console.log('SAVE',changes.length);
    expect(changes.filter(s=>s.includes('保存済み'))).toHaveLength(1);
    expect(changes.filter(s=>s.includes('保存中'))).toHaveLength(1);
    await page.reload();
    await expect(input).toHaveValue('abcdef');
  });
}

if(process.env.ARI_EDITOR_OUT && process.env.ARI_EDITOR_FOCUS) test('単体エディタ 見出しと本文への移動・プレビュー復帰',async({page})=>{
  await openStandalone(page,'合成作品','合成本文');
  const body=page.getByRole('textbox',{name:'本文',exact:true});
  console.log('EDITOR',await page.getByRole('heading',{level:1}).count(),await page.getByRole('link',{name:'本文へスキップ'}).count());
  await expect(page.getByRole('heading',{level:1,name:'原稿エディタ'})).toHaveCount(1);
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link',{name:'本文へスキップ'})).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(body).toBeFocused();
  await body.evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(1,3));
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  await expect(page.locator('.draft-proof')).toBeFocused();
  await expect(page.getByRole('heading',{level:2,name:'組版プレビュー'})).toHaveCount(1);
  await page.locator('.commands button').last().click();
  await expect(body).toBeFocused();
  expect(await body.evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])).toEqual([1,3]);
});

async function openStandalone(page: Page,title:string,content:string,fresh=false) {
  const root=resolve(process.env.ARI_EDITOR_OUT!);
  const base='http://127.0.0.1:5197/ari-preview-editor/';
  const raw=JSON.stringify({title,content,subtitle:'',author:'例',authorMessage:'保存確認',previewMode:'production',authorIndentMode:'none'});
  if(!fresh) await page.addInitScript(raw=>{
    if(!localStorage.getItem('ari_preview_editor_draft_v2')) localStorage.setItem('ari_preview_editor_draft_v2',raw);
  },raw);
  const unexpected:string[]=[];
  await page.route('**/*',route=>{
    const req=route.request();
    if(!req.url().startsWith(base)||req.method()!=='GET'){
      unexpected.push(req.method()); return route.abort();
    }
    const file=resolve(root,new URL(req.url()).pathname.slice('/ari-preview-editor/'.length)||'index.html');
    if(!file.startsWith(root+sep))return route.abort();
    return route.fulfill({path:file});
  });
  await page.goto(base);
  await expect(page.getByText(fresh?'サンプル原稿':'✓ この端末に保存済み',{exact:true})).toBeVisible();
  expect(await page.evaluate(()=>localStorage.getItem('ari_preview_editor_draft_v2'))).toBe(fresh?null:raw);
  return unexpected;
}

if(process.env.ARI_EDITOR_OUT) test('単体エディタ 学術論文PDFを手動生成する',async({page},testInfo)=>{
  const body=['｜本文[^a]と｜補足[@b]。','[^a]: 脚注の説明。','[@b]: 傍注の説明。'].join('\n');
  const unexpected=await openStandalone(page,'日本語PDF試験',body);
  const requests:string[]=[];
  page.on('request',r=>requests.push(r.url()));
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  const button=page.getByRole('button',{name:'印刷向けPDFをダウンロード'});
  await expect(button).toBeVisible();
  expect(requests.filter(url=>url.includes('journal-serif.woff'))).toEqual([]);
  const download=page.waitForEvent('download');
  await button.click();
  const file=testInfo.outputPath('standalone-journal.pdf');
  await (await download).saveAs(file);
  const bytes=readFileSync(file);
  expect(bytes.length).toBeLessThan(500000);
  const pdf=await getDocument({data:new Uint8Array(bytes),isEvalSupported:false,useSystemFonts:false}).promise;
  try {
    const page=await pdf.getPage(1);
    const content=await page.getTextContent();
    const text=content.items.map(item=>'str' in item?item.str:'').join('');
    expect(text).toContain('脚注の説明。');
    expect(text).toContain('傍注の説明。');
    const viewport=page.getViewport({scale:1});
    const canvas=createCanvas(Math.ceil(viewport.width),Math.ceil(viewport.height));
    const context=canvas.getContext('2d');
    await page.render({canvas:canvas as unknown as HTMLCanvasElement,
      canvasContext:context as unknown as CanvasRenderingContext2D,viewport}).promise;
    const pixels=context.getImageData(54,75,320,150).data;
    let dark=0;
    for(let i=0;i<pixels.length;i+=4) if(pixels[i]<160&&pixels[i+1]<160&&pixels[i+2]<160) dark++;
    expect(dark).toBeGreaterThan(500);
  } finally { await pdf.destroy(); }
  expect(unexpected).toEqual([]);
});

if(process.env.ARI_EDITOR_OUT) test('単体エディタで破損・競合・保存失敗時に元の原稿を保持する',async({page,context})=>{
  const key='ari_preview_editor_draft_v2';
  const unexpected=await openStandalone(page,'合成原稿','変更前');
  const body=page.getByLabel('本文',{exact:true});
  const raw=()=>page.evaluate(k=>localStorage.getItem(k),key);
  const original=await raw();
  await page.evaluate(()=>{Storage.prototype.setItem=()=>{throw new Error('quota')};});
  await body.fill('未保存の変更');
  await expect(page.locator('.commands [role=alert]')).toContainText('保存できません');
  await expect(body).toHaveValue('未保存の変更');
  for (const full of [false,true]) {
    const pending=page.waitForEvent('download');
    await page.getByRole('button',{name:full?/全項目を書き出す/:/本文を書き出す/}).click();
    const file=await pending;
    expect(file.suggestedFilename()).toBe(full?'ari-manuscript.json':'ari-body.txt');
    const text=readFileSync(await file.path(),'utf8');
    if(full) expect(JSON.parse(text)).toEqual({...JSON.parse(original!),content:'未保存の変更'});
    else expect(text).toBe('未保存の変更');
    await file.delete();
  }
  expect(await raw()).toBe(original);
  await page.evaluate(k=>localStorage.removeItem(k),key);
  await page.reload();
  await page.evaluate(k=>localStorage.setItem(k,'{broken'),key);
  await page.reload();
  await expect(page.locator('.commands [role=alert]')).toContainText('読み込めません');
  await body.fill('上書き禁止');
  await page.waitForTimeout(400);
  expect(await raw()).toBe('{broken');
  await page.evaluate(k=>localStorage.removeItem(k),key);
  await page.reload();
  await expect(body).toHaveValue('変更前');
  const other=await context.newPage();
  await openStandalone(other,'合成原稿','変更前');
  await body.fill('先に保存した内容');
  await expect(other.locator('.commands [role=alert]')).toContainText('別タブ');
  await other.getByLabel('本文',{exact:true}).fill('別タブの入力');
  await other.getByRole('button',{name:'設定'}).click();
  await expect(other.getByRole('button',{name:'下書きを消去'})).toBeDisabled();
  await expect(other.getByLabel('本文',{exact:true})).toHaveValue('別タブの入力');
  expect(JSON.parse((await raw())!).content).toBe('先に保存した内容');
  expect(unexpected).toEqual([]);
  await page.addInitScript(()=>Object.defineProperty(navigator,'locks',{value:undefined}));
  await page.reload();
  await expect(page.locator('.commands [role=alert]')).toContainText('未対応');
  await expect(body).toHaveValue('先に保存した内容');
  await body.fill('排他制御なし');
  await page.getByRole('button',{name:'設定'}).click();
  await expect(page.getByRole('button',{name:'下書きを消去'})).toBeDisabled();
  expect(JSON.parse((await raw())!).content).toBe('先に保存した内容');
});

if(process.env.ARI_EDITOR_OUT) for(const width of [320,1366]) test('単体エディタ 初回案内と空原稿の保護 '+width,async({page})=>{
  await page.setViewportSize({width,height:720});
  const unexpected=await openStandalone(page,'','',true);
  const body=page.getByLabel('本文',{exact:true});
  const button=(name:string)=>page.getByRole('button',{name,exact:true});
  await expect(body).toHaveValue(/朝の図書室/);
  await expect(page.getByText(/エラー [1-9]/)).toHaveCount(0);
  for (const label of ['使い方','設定','記法ガイド']) {
    await button(label).press('Enter');
    const panel=page.getByRole('dialog',{name:label});
    await expect(panel.getByRole('heading',{name:label,exact:true})).toBeInViewport();
    if(label==='設定') await panel.getByRole('radio').nth(1).check();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(label==='記法ガイド'?body:button(label)).toBeFocused();
  }
  expect(await page.evaluate(()=>localStorage.getItem('ari_preview_editor_draft_v2'))).toBeNull();
  const format=button('太字');
  if(width===320) {
    await expect(format).toBeHidden();
    await page.getByRole('button',{name:/^書式 /}).click();
  }
  await expect(format).toBeVisible();
  await expect(page.locator('.commands')).toBeInViewport();
  await button('白紙から始める').click();
  await expect(body).toBeFocused();
  await body.fill('一時入力');
  await expect(page.locator('.save-label')).toContainText('保存済み');
  await body.fill('');
  await expect(page.locator('.save-label')).toContainText('保存済み');
  await page.reload();
  await expect(page.locator('.save-label')).toContainText('保存済み');
  await expect(body).toHaveValue('');
  await expect(button('白紙から始める')).toHaveCount(0);
  expect(unexpected).toEqual([]);
});

if(process.env.ARI_EDITOR_OUT) for (const width of [390,1366]) test('単体エディタ 末尾での設定と手元の選択を維持 '+width,async({page})=>{
  await page.setViewportSize({width,height:620});
  const unexpected=await openStandalone(page,'選択テスト',samples.story);
  const body=page.getByLabel('本文',{exact:true});
  await body.focus();
  await body.press('Control+Home');
  await body.press('Shift+ArrowRight');
  const y=await page.evaluate(()=>{scrollTo(0,document.documentElement.scrollHeight);return scrollY;});
  expect(y).toBeGreaterThan(0);
  const settings=page.getByRole('button',{name:'設定',exact:true});
  // Locator.click scrolls sticky controls into view before pointerdown.
  const rect=await settings.boundingBox();
  expect(rect).not.toBeNull();
  await page.mouse.click(rect!.x+rect!.width/2,rect!.y+rect!.height/2);
  await expect(page.getByRole('dialog')).toBeVisible();
  expect(await page.evaluate(()=>scrollY)).toBe(y);
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
  expect(await page.evaluate(()=>scrollY)).toBe(y);
  expect(await body.evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])).toEqual([0,1]);
  expect(unexpected).toEqual([]);
});

if(process.env.ARI_EDITOR_OUT) test('単体エディタ 一時編集と読み込み・プレビューのフォーカス',async({page})=>{
  await page.setViewportSize({width:390,height:844});
  const unexpected=await openStandalone(page,'','',true);
  const body=page.getByLabel('本文',{exact:true});
  await page.getByLabel('タイトル',{exact:true}).fill('試験');
  await expect(body).toHaveValue('');
  await expect(page.locator('.save-label')).toContainText('保存済み');
  const saved=()=>page.evaluate(()=>localStorage.getItem('ari_preview_editor_draft_v2'));
  const original=await saved();
  await page.goto(page.url()+'?temporary=1');
  await expect(page.locator('.save-label')).toContainText('一時編集');
  await page.locator('.metadata summary').click();
  const input=page.locator('input[type=file]');
  await input.setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from('{}')});
  await expect(page.locator('.metadata [role=alert]')).toBeVisible();
  for(const accept of [false,true]){
    page.once('dialog',dialog=>accept?dialog.accept():dialog.dismiss());
    await input.setInputFiles({name:'article.txt',mimeType:'text/plain',buffer:Buffer.from('本文例')});
    await expect(body).toHaveValue(accept?'本文例':'');
  }
  const format=page.getByRole('button',{name:/^書式 /});
  await format.click();
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  await expect(page.locator('.draft-proof')).toBeFocused();
  await page.locator('.commands button').last().click();
  await expect(body).toBeFocused();
  await expect(format).toHaveAttribute('aria-expanded','true');
  await expect(input).toBeVisible();
  expect(await saved()).toBe(original);
  expect(unexpected).toEqual([]);
});

if(!process.env.ARI_EDITOR_OUT)for(const width of [375,1366])test('公開・旧版・投稿プレビューの文字位置 '+width,async({page,context})=>{
 await page.setViewportSize({width,height:850});
 const story=samples.story,title='十二人目のあとで';
 const reader=await context.newPage();
 await reader.setViewportSize({width,height:850});
 await reader.goto('http://127.0.0.1:5179/');
 await expect(reader.locator('.entry-title-link').first()).toBeVisible();
 await reader.evaluate(({title,story})=>{
   const key='bunsho_novels_v2',novels=JSON.parse(localStorage.getItem(key)!);
   novels.push({...novels[0],id:'layout-sample',title,body:story,description:'',authorIndentMode:'none'});
   localStorage.setItem(key,JSON.stringify(novels));
 },{title,story});
 await reader.goto('http://127.0.0.1:5179/read/layout-sample');
 const expected=await geometry(reader);
 await page.route('**/rpc/read_editions',r=>r.fulfill({json:{current:1,versions:[{num:1,kind:'start',published:'2026-01-01',doc:{title,body:story,authorIndentMode:'none'}}]}}));
 await page.goto('/read/layout-sample/v/1');
 expect(await geometry(page)).toEqual(expected);
 await reader.goto('http://127.0.0.1:5179/post');
 await reader.getByLabel('タイトル',{exact:true}).fill(title);
 await reader.getByLabel('本文',{exact:true}).fill(story);
 await reader.getByRole('tab',{name:'プレビュー'}).click();
 await expect(reader.getByRole('tabpanel',{name:'プレビュー'})).toBeFocused();
 expect(await geometry(reader)).toEqual(expected);
});

if(process.env.ARI_EDITOR_OUT)test('単体エディタ 消去失敗を保存失敗と区別し入力を維持',async({page})=>{
  await openStandalone(page,'合成確認','残す内容');
  page.on('dialog',d=>d.accept());
  await page.evaluate(()=>{Storage.prototype.removeItem=()=>{throw Error('denied')}});
  await page.getByRole('button',{name:'設定',exact:true}).click();
  await page.getByRole('button',{name:'下書きを消去'}).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('消去できません');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button',{name:'保存を再試行'})).toHaveCount(0);
  await expect(page.getByLabel('本文',{exact:true})).toHaveValue('残す内容');
  expect(await page.evaluate(()=>JSON.parse(localStorage.getItem('ari_preview_editor_draft_v2')!).content)).toBe('残す内容');
});

if(process.env.ARI_EDITOR_OUT) test('単体エディタ WebKit 375px の空白表示と公開組版',async()=>{
  const browser=await webkit.launch();
  try {
    const context=await browser.newContext({viewport:{width:375,height:667},hasTouch:true,isMobile:true,deviceScaleFactor:2});
    const reader=await context.newPage(), editor=await context.newPage();
    const title='一枚の観測', story=samples.article;
    const unexpected=await openStandalone(editor,title,story);
    await reader.goto('http://127.0.0.1:5179/post');
    await reader.getByLabel('タイトル',{exact:true}).fill(title);
    await reader.getByLabel('本文',{exact:true}).fill(story);
    const metrics=async (p:Page)=>p.getByLabel('本文',{exact:true}).evaluate(e=>{
      const s=getComputedStyle(e);
      return [s.fontSize,s.lineHeight,s.tabSize,s.fontFamily,s.padding];
    });
    expect(await metrics(editor)).toEqual(await metrics(reader));
    const controls=async (p:Page)=>{
      const body=p.getByLabel('本文',{exact:true});
      await expect(body).toHaveAttribute('spellcheck','false');
      await p.getByLabel('空白の表示オプション').tap();
      const sizes=await p.locator('.mark-range button, .mark-range input, .space-tools input[type=checkbox]').evaluateAll(nodes=>
        nodes.map(node=>[node.clientWidth,node.clientHeight]));
      expect(sizes).toHaveLength(4);
      await p.getByLabel('空白の表示オプション').tap();
      return sizes;
    };
    for(const colorScheme of ['light','dark'] as const){
      for(const p of [editor,reader])await p.emulateMedia({colorScheme});
      expect(await controls(editor)).toEqual(await controls(reader));
    }
    for(const p of [editor,reader]){
      await p.getByRole('button',{name:/空白を表示/}).tap();
      await expect(p.locator('.space-mark').first()).toBeAttached();
      await expect(p.getByLabel('本文',{exact:true})).toHaveValue(story);
      await p.getByLabel('空白の表示オプション').tap();
      await p.getByLabel(/大きく濃く/).check();
      await expect(p.locator('.space-marks.strong')).toHaveCSS('opacity','0.8');
      await p.getByLabel('空白の表示オプション').tap();
      await p.getByRole(p===reader?'tab':'button',{name:'プレビュー',exact:true}).tap();
    }
    expect(await geometry(editor)).toEqual(await geometry(reader));
    expect(unexpected).toEqual([]);
  } finally { await browser.close(); }
});

if(process.env.ARI_EDITOR_OUT)test('単体エディタから投稿欄へ原稿を往復し一時編集で開く',async({page,context})=>{
 const unexpected=await openStandalone(page,'十二人目のあとで',samples.story);
 const post=await context.newPage();
 await post.goto('http://127.0.0.1:5179/post');
 const transfer=async(from:Page,to:Page)=>{
   const next=from.waitForEvent('download');
   await from.locator('.export-controls button').first().click();
   const file=await next;
   to.once('dialog',d=>d.accept());
   await to.locator('.manuscript-file input').setInputFiles({name:'test.json',mimeType:'application/json',buffer:readFileSync(await file.path())});
   await expect(to.getByLabel('本文',{exact:true})).toHaveValue(samples.story);
   await expect(to.getByLabel('タイトル',{exact:true})).toHaveValue('十二人目のあとで');
 };
 await page.locator('.metadata summary').click();
 const message=page.getByLabel('作者メッセージ',{exact:true});
 await message.fill('第1行\n第2行');
 await message.press('End');
 await message.press('x');
 await expect(page.locator('.save-label')).toContainText('保存済み');
 await transfer(page,post);
 await expect(post.getByLabel('作者からのメッセージ')).toHaveValue('第1行\n第2行x');
 const stored=()=>page.evaluate(()=>localStorage.getItem('ari_preview_editor_draft_v2'));
 const original=await stored();
 await page.goto(page.url()+'?temporary=1');
 await page.locator('.metadata summary').click();
 await transfer(post,page);
 await expect(message).toHaveValue('第1行\n第2行x');
 const input=page.locator('.manuscript-file input');
 const choose=()=>input.setInputFiles({name:'next.txt',mimeType:'text/plain',buffer:Buffer.from(samples.article)});
 const fresh=page.getByRole('button',{name:'新しい原稿として開く'});
 await choose();
 await expect(fresh).toBeFocused();
 await page.locator('.manuscript-file').getByText('キャンセル').click();
 await expect(input).toBeFocused();
 await expect(page.getByLabel('本文',{exact:true})).toHaveValue(samples.story);
 for(const keep of [true,false]){
   await choose();
   page.once('dialog',d=>d.accept());
   await (keep?page.getByText('本文だけ差し替える',{exact:true}):fresh).click();
   await expect(page.getByLabel('本文',{exact:true})).toBeFocused();
   await expect(page.getByLabel('本文',{exact:true})).toHaveValue(samples.article);
   await expect(message).toHaveValue(keep?'第1行\n第2行x':'');
   await expect(page.getByLabel('作者名',{exact:true})).toHaveValue(keep?'例':'');
   await expect(page.getByLabel('タイトル',{exact:true})).toHaveValue(keep?'十二人目のあとで':'');
 }
 expect(await stored()).toBe(original);
 expect(unexpected).toEqual([]);
});

if(process.env.ARI_EDITOR_OUT && process.env.ARI_EDITOR_FOCUS) test('単体エディタ 脚注から素早く戻るときのフォーカス',async({page})=>{
  await page.setViewportSize({width:390,height:850});
  await openStandalone(page,'合成作品','合成の｜用語[^]。\n\n[^用語]: 確認用の説明。');
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  await checkEarlyReturn(page);
});

if(process.env.ARI_EDITOR_OUT)test('単体エディタ 長い脚注を読んでから番号を押せる',async({page})=>{
  await page.setViewportSize({width:960,height:600});
  const requests=await openStandalone(page,'脚注の確認',longFootnote);
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  await checkFootnoteHit(page);
  expect(requests).toEqual([]);
});

if(process.env.ARI_EDITOR_OUT) test('単体エディタ 傍注の復帰は参照元が見えないときだけ末尾に表示する',async({page})=>{
  await page.setViewportSize({width:1600,height:720});
  const requests=await openStandalone(page,'傍注の復帰試験',marginReturnSample);
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  await checkMarginReturn(page);
  expect(requests).toEqual([]);
});
