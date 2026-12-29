import {test,expect} from 'playwright/test';
import {emptyDraft,sealManaged} from '../lib/adminDraftCrypto';
if(process.env.ARI_COST) for(const width of (process.env.ARI_MATRIX?[320,375,430,768,1024,1920]:process.env.ARI_TOUCH?[390]:[1366,390])) test.describe('width '+width,()=>{
  test.use({hasTouch:width<=430,isMobile:width<=430 && !!process.env.ARI_MOBILE,colorScheme:process.env.ARI_MATRIX?"dark":"light"});
  test('原稿操作計測 '+width, async({page})=>{
  test.setTimeout(150000);page.setDefaultTimeout(10000);
  const height=width<=430?844:850;
  await page.setViewportSize({width,height});
  const owner='00000000-0000-0000-0000-000000000001';
  const seal=(v:unknown,id:string,kind:string)=>sealManaged(v,'a'.repeat(64),JSON.stringify(['ari-draft-v1',owner,id,kind]));
  let check='';
  const target='雨の図書室';
  const titles=['風の記録','月夜の帰り道','小さな灯り','午後の停留所','海辺の手紙'];
  const rows:{id:string;label:string;revision:number;updatedAt:string;trashedAt:null;publishedId:null}[]=[];
  for(let i=0;i<100;i++){
    const id=crypto.randomUUID(),title=i===59?target:titles[i%5]+' ・ '+(i+1);
    rows.push({id,label:await seal(title,id,'label'),updatedAt:new Date(Date.UTC(2026,11,28)-86400000*i).toISOString(),revision:1,trashedAt:null,publishedId:null});
  }
  const draft=rows[59];
  let data=await seal({...emptyDraft(),title:target,author:'藤野 みのり',body:'　雨の日の図書室は、いつもより静かだった。\n\n'+ '　窓際の机には読みかけの本があった。\n\n'.repeat(50)+'最後の一行。'},draft.id,'body');
  const errors:string[]=[];
  page.on('pageerror',e=>errors.push(e.name));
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
    } else if(url.pathname.endsWith('/rpc/admin_article_page')){ await route.fulfill({json:{total:0,items:[]}});
    } else if (url.pathname.endsWith('/rpc/admin_draft_action') && method === 'POST') {
      const a = route.request().postDataJSON();
      const reply = (json: unknown) => route.fulfill({ json });

      if(a.action==='key_register')check=a.encrypted_body;
      if(a.action==='key_register'||a.action==='key_check')return reply(check?{ciphertext:check}:null);
      if(a.action==='list')return reply(rows);
      if(a.draft_id!==draft.id) return route.abort();
      if(a.action==='save'||a.action==='autosave'){data=a.encrypted_body;draft.label=a.encrypted_label;draft.revision++;}
      return reply({...draft,body:data});
    } else await route.fulfill({json:[]});
  });
    await page.goto('/admin');
  await page.locator('input[type=email]').fill('admin@example.test');
  await page.locator('input[type=password]').fill('test-password');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('ログイン').click();

  await page.evaluate(()=>{
    const w=window as any;
    w.stats={clicks:0,path:0,scroll:0,straight:0};
    let x=innerWidth/2,y=innerHeight/2,a=x,b=y;
    const positions=new Map();
    document.addEventListener('scroll',e=>{
      const node=e.target===document?document.scrollingElement:e.target as HTMLElement;
      if(!node||node.tagName==='TEXTAREA')return;
      const v=node.scrollTop;
      w.stats.scroll+=Math.abs(v-(positions.get(node)??0));positions.set(node,v);
    },true);
    document.addEventListener('mousemove',e=>{w.stats.path+=Math.hypot(e.clientX-x,e.clientY-y);x=e.clientX;y=e.clientY;});
    document.addEventListener('click',e=>{w.stats.clicks++;w.stats.straight+=Math.hypot(e.clientX-a,e.clientY-b);a=e.clientX;b=e.clientY;});
  });
  const shot=async(name:string)=>{if(process.env.ARI_SHOTS)await page.screenshot({path:process.env.ARI_SHOTS+'/'+process.env.ARI_COST+'-'+width+'-'+name+'.png'})};
  const stats=async()=>page.evaluate(()=>(window as any).stats);
  const fromLogin=Date.now();
  await expect(page.locator('.private-index time').first()).toBeVisible({timeout:90000});
  console.log(width,'open',JSON.stringify(await stats()),Date.now()-fromLogin);
  const body=page.locator('.admin-drafts textarea[aria-label="本文"]');
  await shot('list');
  const start=fromLogin;
  const activate=async (loc:import('playwright/test').Locator)=>width<=430?loc.tap({timeout:7500}):loc.click();
  const search=page.getByRole('searchbox',{name:'作品名・投稿者を検索'});
  if(await search.count()){await activate(search);await search.fill(target);}
  const item=page.locator('.draft-list li').filter({hasText:target});
  await activate(page.locator('.private-index button').filter({hasText:target}));
  await expect(body).toHaveValue(/最後の一行/,{timeout:30000});
  if(!await body.evaluate(el=>el===document.activeElement)){await body.evaluate(el=>el.scrollIntoView({block:'center'}));await activate(body);}
  console.log(width,'editing',JSON.stringify(await stats()),Date.now()-start);
  await body.press('Control+End');await body.press('X');
  await shot('edit');
  await activate(button('下書き保存'));
  await expect(page.locator('.draft-editor:visible').getByText(/保存済み /).or(page.locator('.admin-drafts > p').filter({hasText:/保存済み /})).first()).toBeVisible({timeout:30000});
  console.log(width,'save',await stats(),Date.now()-start);
  await expect(button('プレビュー').first()).toBeEnabled({timeout:60000});
  await activate(button('プレビュー').first());
  const end=page.locator('.article-paragraphs p').filter({hasText:'最後の一行'});
  if(width<=430){
    await end.scrollIntoViewIfNeeded();
    const box=(await end.boundingBox())!;
    for(let i=0;i<2;i++) await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);
  } else await end.dblclick(); await expect(body).toBeFocused();
  await body.press('Y');await activate(button('プレビュー').first());
  await expect(end).toContainText('Y');
  await page.waitForTimeout(400);
  console.log(width,'cycle',await stats(),(await end.boundingBox())?.y);
  await expect(end).toBeInViewport();
  if(width<=430){
    const search=page.getByRole("searchbox",{name:"原稿を検索"});
    await page.goBack();
    await expect(item.locator('.draft-choice')).toBeFocused({timeout:30000});
    await expect(search).toHaveValue(target);
    await page.goForward();
    await expect(end).toBeVisible();
    await expect(end).toContainText('Y');
    await page.goBack();
    await expect(item.locator('.draft-choice')).toBeFocused();
    await button('施錠する').click();
    await expect(search).toHaveCount(0);
    await expect(page.locator('.admin-drafts')).not.toContainText(target);
  }
  expect(errors).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(width+1);
});
});
