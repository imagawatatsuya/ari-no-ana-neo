import { expect, test, type Page, type Route } from 'playwright/test';

type Row = {id:string; revision:number; body:string; label:string; trashedAt?:string; publishedId?:string};
const api = 'http://127.0.0.1:54329/**';
const button = (p:Page,name:string) => p.getByRole('button',{name,exact:true});
const body = (p:Page) => p.locator('.admin-drafts textarea[aria-label="本文"]');
const copy = (p:Page) => button(p,'別の下書きとして保存');

// Only the server is shared. Neither authentication nor local storage is
// transferred to the second device.
for (const scenario of ['別端末','サイトデータ消去','未到達','同時作成','同時作成で別内容','ごみ箱','公開済み','追加複製','一覧取得失敗','同じ版番号で再作成'] as const) {
  test('下書きの端末間複製 '+scenario,async({page,browser,baseURL})=>{
    test.setTimeout(60000);
    const owner='00000000-0000-4000-8000-000000000001';
    const rows=new Map<string,Row>();
    const creates:string[]=[], updates:string[]=[];
    let stale=false,fail=false;
    const server=async(route:Route)=>{
      const path=new URL(route.request().url()).pathname;
      const reply=(json:unknown)=>route.fulfill({json});
      if(path.endsWith('/token')){
        const exp=Math.floor(Date.now()/1000)+3600;
        const access_token=[btoa(JSON.stringify({alg:'HS256',typ:'JWT'})),btoa(JSON.stringify({sub:owner,exp,role:'authenticated'})),'test-signature'].join('.');
        return reply({access_token,refresh_token:'test-refresh',expires_in:3600,token_type:'bearer',user:{id:owner,email:'admin@example.test',aud:'authenticated',role:'authenticated'}});
      }
      if(path.endsWith('/admin_users'))return reply({user_id:owner});
      if(path.endsWith('/admin_article_page'))return reply({total:0,items:[]});
      if(path.endsWith('/admin_manuscript_key'))return reply('a'.repeat(64));
      if(!path.endsWith('/admin_draft_action'))return reply([]);
      const a=route.request().postDataJSON();
      const row=rows.get(a.draft_id);
      switch(a.action){
        case 'key_check':return reply(null);
        case 'list':
          if(fail)return route.abort();
          return reply([...rows.values()].filter(r=>!stale||r.id===creates[0]).map(({body,...entry})=>entry));
        case 'get':return row?reply(row):route.fulfill({status:403,json:{code:'42501'}});
        case 'create':{
          creates.push(a.draft_id);
          if(row){stale=false;return route.fulfill({status:409,json:{code:'23505'}});}
          if(creates.length===2 && scenario==='未到達')return route.abort();
          rows.set(a.draft_id,{id:a.draft_id,revision:1,body:a.encrypted_body,label:a.encrypted_label});
          if(creates.length===2)return route.abort();
          return reply({id:a.draft_id,revision:1});
        }
        case 'save':case 'autosave':
          updates.push(a.draft_id);
          if(!row||row.revision!==a.expected_revision||a.publication?.expectedCopyLabel!==row.label)
            return route.fulfill({status:409,json:{code:'40001'}});
          row.revision++;row.body=a.encrypted_body;row.label=a.encrypted_label;
          return reply({id:row.id,revision:row.revision});
        default:return route.fulfill({status:400,json:{}});
      }
    };
    const login=async(p:Page)=>{
      p.on('dialog',d=>void d.accept());
      await p.goto('/admin');
      await p.locator('input[type=email]').fill('admin@example.test');
      await p.locator('input[type=password]').fill('test-password');
      await button(p,'ログイン').click();
      await button(p,'＋ 新しい原稿').click();
      await expect(button(p,'下書き保存')).toBeEnabled();
    };
    await page.context().route(api,server);
    await login(page);
    await page.getByLabel('タイトル',{exact:true}).fill('端末間テスト');
    await page.getByLabel('作者名',{exact:true}).fill('架空');
    await body(page).fill('元原稿');
    await button(page,'下書き保存').click();
    await expect(copy(page)).toBeEnabled();
    if(scenario==='別端末'||scenario==='同時作成で別内容')await body(page).fill('複製だけの変更');
    await copy(page).click();
    await expect(page.locator('.draft-state')).toContainText('複製の保存結果が未確認');
    expect(creates).toHaveLength(2);
    const [source,destination]=creates;
    const original={...rows.get(source)!};
    if(scenario==='ごみ箱')rows.get(destination)!.trashedAt='2026-01-01';
    if(scenario==='公開済み')rows.get(destination)!.publishedId='published';
    const cleared=scenario==='サイトデータ消去';
    const context=cleared?page.context():await browser.newContext({baseURL});
    if(cleared){
      const session=await context.newCDPSession(page);
      await session.send('Storage.clearDataForOrigin',{origin:new URL(page.url()).origin,storageTypes:'all'});
      await session.detach();
    }else await context.route(api,server);
    await page.close();
    try {
      const next=await context.newPage();
      stale=scenario.startsWith('同時作成');
      await login(next);
      await next.locator('.draft-choice').first().click();
      await expect(body(next)).toHaveValue('元原稿');
      await expect(next.getByText(/複製の保存結果が未確認/)).toHaveCount(0);
      fail=scenario==='一覧取得失敗';
      await copy(next).click();
      await expect(copy(next)).toBeEnabled();
      expect(rows.get(source)).toEqual(original);
      expect(updates).toEqual([]);
      expect(rows.size).toBe(2);
      if(scenario==='未到達'||scenario.startsWith('同時作成')){
        expect(creates).toEqual([source,destination,destination]);
        if(scenario==='同時作成で別内容'){
          await expect(next.locator('.draft-state')).toContainText('上書きせず');
          await expect(body(next)).toHaveValue('元原稿');
          return;
        }
        await expect(next.locator('.draft-state')).toContainText('保存済み');
      }else{
        expect(creates).toEqual([source,destination]);
        if(fail){
          await expect(next.locator('.draft-state')).toContainText('複製先を確認できません');
          return;
        }
        const panel=next.getByRole('group',{name:'保存済みの複製'});
        await expect(panel).toBeVisible();
        if(scenario==='ごみ箱'||scenario==='公開済み'){
          await expect(panel).toContainText(scenario);
          await expect(panel.getByRole('button',{name:/複製を開く/})).toHaveCount(0);
          return;
        }
        if(scenario==='追加複製'){
          await button(next,'もう1件複製する').click();
          await expect.poll(()=>rows.size).toBe(3);
          await expect(copy(next)).toBeEnabled();
          await expect(next.locator('.draft-state')).toContainText('保存済み');
          expect(new Set(creates).size).toBe(3);
          expect(rows.size).toBe(3);
          return;
        }
        await panel.getByRole('button',{name:/複製を開く/}).click();
        // The source and destination may have identical text. The panel
        // disappears only once the decrypted destination becomes current.
        await expect(panel).toBeHidden();
        await expect(copy(next)).toBeEnabled();
        await expect(body(next)).toHaveValue(scenario==='別端末'?'複製だけの変更':'元原稿');
      }
      if(scenario==='同じ版番号で再作成') rows.get(destination)!.label='replacement';
      await body(next).fill('続き');
      await button(next,'下書き保存').click();
      if(scenario==='同じ版番号で再作成'){
        await expect(next.locator('.draft-state')).toContainText('上書きせず');
        expect(updates).toEqual([]);
        return;
      }
      await expect(next.locator('.draft-state')).toContainText('保存済み');
      expect(updates).toEqual([destination]);
      expect(rows.get(source)).toEqual(original);
    }finally{if(!cleared)await context.close();}
  });
}
