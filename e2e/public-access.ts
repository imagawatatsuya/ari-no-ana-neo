import {test,expect,type Page} from 'playwright/test';

const owner = '00000000-0000-0000-0000-000000000001';
const storageKey = 'sb-127-auth-token';
const work = {id:'sample',title:'合成作品',body:'合成本文',author:'架空',date:'2026-01-01',
  is_hidden:false,is_ryuseigai:false,view_count:0,edition_no:2};
const session = (serial=1) => {
  const exp = Math.floor(Date.now()/1000)+3600;
  return {access_token:[btoa('{"alg":"HS256"}'),btoa(JSON.stringify({sub:owner,exp,serial,role:'authenticated'})),'mock'].join('.'),
    expires_at:exp,expires_in:3600,refresh_token:'mock',token_type:'bearer',user:{id:owner,role:'authenticated'}};
};
async function mock(page:Page, signedIn:boolean, delay=0, expired=false) {
  const state = {allowed:true, hidden:false, offline:false, calls:[] as string[], pause:undefined as Promise<void>|undefined,
    refresh:undefined as Promise<void>|undefined};
  const initial=session();
  if (expired) initial.expires_at-=3700;
  if (signedIn) await page.addInitScript(([key,value])=>localStorage.setItem(key,value),[storageKey,JSON.stringify(initial)]);
  await page.route('http://127.0.0.1:54329/**',async route=>{
    const request=route.request();
    const name=new URL(request.url()).pathname.split('/').pop()!;
    const admin=request.headers().authorization?.endsWith('.mock');
    state.calls.push(name+(admin?'*':''));
    if (delay) await new Promise(resolve=>setTimeout(resolve,name==='admin_users'?delay*4:delay));
    if (name==='admin_users') await state.pause;
    if (state.offline) return route.abort();
    const reply=(json:unknown)=>route.fulfill({json});
    if (name==='token') {await state.refresh;return reply(session(2))}
    if (name==='admin_users') return reply(state.allowed && admin ? {user_id:owner}:null);
    if (name==='admin_article_page') return reply({total:0,items:[]});
    if (name==='admin_manuscript_key') return reply('a'.repeat(64));
    if (name==='list_public_novels') return reply(state.hidden?[]:[{...work,total_count:1}]);
    if (name==='novels') return state.hidden && !(admin && state.allowed)
      ? route.fulfill({status:406,json:{code:'PGRST116',message:'missing'}})
      : reply({...work,is_hidden:state.hidden});
    if (name==='read_editions') return reply(state.hidden?null:{current:2,versions:[1,2].map(num=>({
      num,kind:'first',published:work.date,doc:request.postDataJSON().wanted.includes(num)?work:null}))});
    return reply([]);
  });
  return state;
}

async function resume(page:Page) {
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('blur'));
    for(const hidden of [true,false]){
      Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
      document.dispatchEvent(new Event('visibilitychange'));
    }
    window.dispatchEvent(new Event('focus'));
  });
}

async function refreshToken(page:Page) {
  await page.evaluate(({key,next})=>{
    localStorage.setItem(key,JSON.stringify(next));
    const channel=new BroadcastChannel(key);
    channel.postMessage({event:'TOKEN_REFRESHED',session:next});
    channel.close();
  },{key:storageKey,next:session(2)});
}

test('公開通信 一覧は権限確認を待たず、復帰時は公開一覧だけを再取得',async({page})=>{
  const state=await mock(page,true);
  let release!:()=>void;
  state.pause=new Promise(resolve=>{release=resolve});
  await page.goto('/');
  try {
    await expect(page.locator('#root [data-home-work-href]')).toBeVisible();
    await expect.poll(()=>state.calls.includes('admin_users*')).toBe(true);
    await expect(page.getByRole('link',{name:'新規投稿'})).toBeVisible();
  } finally {release()}
  await expect(page.getByRole('link',{name:'新しい原稿'})).toBeVisible();
  expect(state.calls.sort()).toEqual(['admin_users*','list_public_novels']);
  state.calls=[];
  await resume(page);
  await page.waitForLoadState('networkidle');
  await expect.poll(()=>state.calls.length).toBeGreaterThan(0);
  await expect(page.locator('#root [data-home-work-href]')).toBeVisible();
  expect(state.calls).toEqual(['list_public_novels']);
  state.allowed=false;
  await page.getByRole('link',{name:'新しい原稿'}).click();
  await expect(page.getByRole('alert')).toContainText('管理者権限');
  expect(state.calls).toEqual(['list_public_novels','admin_users*']);
});

test('公開通信 本文・感想・版履歴は匿名、認証更新では未送信の感想を維持',async({page})=>{
  const state=await mock(page,true);
  await page.goto('/read/sample');
  const area=page.locator('.comment-form textarea');
  await area.fill('送信前');
  await page.waitForLoadState('networkidle');
  expect(state.calls.sort()).toEqual(['comments','increment_novel_view','novels','read_editions']);
  state.calls=[];
  await refreshToken(page);
  await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,150)));
  expect(state.calls).toEqual([]);
  await resume(page);
  await expect.poll(()=>state.calls.length).toBeGreaterThanOrEqual(3);
  await expect(area).toHaveValue('送信前');
  expect(state.calls.sort()).toEqual(['comments','novels','read_editions']);
  state.calls=[];
  state.offline=true;
  await resume(page);
  await expect(page.getByRole('button',{name:'再読み込み'})).toBeVisible();
  expect(await page.content()).not.toContain('合成本文');
  expect(state.calls).not.toContain('admin_users*');
  state.offline=false;
  await page.getByRole('button',{name:'再読み込み'}).click();
  await expect(area).toHaveValue('送信前');
});

test('公開通信 非表示への変更と失権時は古い本文も管理者取得も遮断',async({page})=>{
  const state=await mock(page,true);
  await page.goto('/read/sample');
  await expect(page.locator('.article-title')).toBeVisible();
  state.hidden=true;
  let release!:()=>void;
  state.pause=new Promise(resolve=>{release=resolve});
  try {
    await resume(page);
    await expect.poll(()=>state.calls.includes('admin_users*')).toBe(true);
    expect(await page.content()).not.toContain('合成本文');
    await expect(page.locator('.reader-top-nav')).toHaveCount(0);
    expect(state.calls).not.toContain('novels*');
  } finally {release()}
  await expect(page.locator('.article-title')).toBeVisible();
  await expect(page.locator('.reader-top-nav .edition-link')).toHaveCount(0);
  expect(state.calls.filter(name=>name==='novels*')).toHaveLength(1);
  state.allowed=false;
  await refreshToken(page);
  await expect(page.getByText(/投稿が見つからないか/)).toBeVisible();
  await expect(page.locator('.reader-top-nav')).toHaveCount(0);
  expect(await page.content()).not.toContain('合成本文');
  expect(state.calls.filter(name=>name==='novels*')).toHaveLength(1);
});

test('公開通信 旧版のBFCache復帰とフォーカスを統合し公開停止を反映',async({page})=>{
  const state=await mock(page,true,0,true);
  await page.goto('/read/sample/v/1');
  await expect(page.locator('.article-title')).toBeVisible();
  expect(state.calls).toEqual(['read_editions']);
  state.hidden=true;
  await page.evaluate(()=>{
    window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}));
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true}));
  });
  await expect(page.getByRole('alert')).toBeVisible();
  expect(state.calls).toEqual(['read_editions','read_editions']);
  expect(await page.content()).not.toContain('合成本文');
});

test('公開通信 管理画面では60秒の権限確認を維持し失権時に閉じる',async({page})=>{
  await page.clock.install();
  const state=await mock(page,true);
  await page.goto('/admin');
  await expect(page.getByRole('button',{name:'ログアウト'})).toBeVisible();
  expect(state.calls.some(name=>name.startsWith('list_public_novels'))).toBe(false);
  state.allowed=false;
  await page.clock.fastForward(60_000);
  await expect(page.getByRole('alert')).toContainText('管理者権限');
  await expect(page.locator('.admin-workspace .admin-primary')).toHaveCount(0);
  expect(state.calls.filter(name=>name==='admin_users*')).toHaveLength(2);
});

test('公開通信 セッション更新中でも本文と感想と版履歴を取得する',async({page})=>{
  const state=await mock(page,true,0,true);
  let release!:()=>void;
  state.refresh=new Promise(resolve=>{release=resolve});
  try {
    await page.goto('/read/sample');
    await expect.poll(()=>state.calls.includes('token')).toBe(true);
    await expect(page.locator('.article-title')).toBeVisible();
    await expect.poll(()=>state.calls.includes('read_editions')).toBe(true);
    expect(state.calls).toContain('comments');
    expect(state.calls).toContain('novels');
    await page.locator('.comment-form textarea').fill('更新中の入力');
  } finally {release()}
  await page.waitForLoadState('networkidle');
  await expect(page.locator('.comment-form textarea')).toHaveValue('更新中の入力');
  expect(state.calls.filter(name=>name.startsWith('novels'))).toEqual(['novels']);
  expect(state.calls.filter(name=>name.startsWith('read_editions'))).toEqual(['read_editions']);
  expect(state.calls).not.toContain('admin_users*');
});

test('公開通信 30秒確認で非表示化と管理者の失権を反映',async({page})=>{
  await page.clock.install();
  const state=await mock(page,true);
  await page.goto('/read/sample');
  await expect(page.locator('.article-title')).toBeVisible();
  state.hidden=true;
  await page.clock.fastForward(30_000);
  await expect.poll(()=>state.calls.includes('novels*')).toBe(true);
  await expect(page.locator('.article-title')).toBeVisible();
  state.allowed=false;
  await page.clock.fastForward(30_000);
  await expect.poll(()=>state.calls.filter(name=>name==='admin_users*').length).toBe(2);
  await expect(page.getByText(/投稿が見つからないか/)).toBeVisible();
  expect(state.calls.filter(name=>name==='novels*')).toHaveLength(1);
  expect(await page.content()).not.toContain('合成本文');
});

test('公開通信 管理画面は復帰時の通信断で遮断し再確認後に復帰',async({page})=>{
  const state=await mock(page,true);
  await page.goto('/admin');
  const logout=page.getByRole('button',{name:'ログアウト'});
  await expect(logout).toBeVisible();
  await page.waitForLoadState('networkidle');
  state.offline=true;
  await resume(page);
  await expect(page.getByText(/管理者権限の確認に失敗/)).toBeVisible();
  await expect(logout).toHaveCount(0);
  state.offline=false;
  await page.getByRole('button',{name:'再確認'}).click();
  await expect(logout).toBeVisible();
});

test('公開通信 管理画面は非表示・切断後の遅い許可応答で再表示しない',async({page})=>{
  const state=await mock(page,true);
  await page.goto('/admin');
  const logout=page.getByRole('button',{name:'ログアウト'});
  await expect(logout).toBeVisible();
  await page.waitForLoadState('networkidle');
  let release!:()=>void;
  state.pause=new Promise(resolve=>{release=resolve});
  const visibility=(hidden:boolean)=>page.evaluate(value=>{
    Object.defineProperty(document,'hidden',{configurable:true,value});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  try {
    await visibility(true);
    await expect(logout).toHaveCount(0);
    await visibility(false);
    await expect.poll(()=>state.calls.filter(name=>name==='admin_users*').length).toBe(2);
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
  } finally {release()}
  await page.waitForLoadState('networkidle');
  await expect(logout).toHaveCount(0);
  state.allowed=false;
  await page.evaluate(()=>window.dispatchEvent(new Event('online')));
  await expect(page.getByRole('alert')).toContainText('管理者権限');
  await expect(logout).toHaveCount(0);
});

test('公開通信 別タブの非表示通知で本文を遮断し古い応答を破棄',async({page,context})=>{
  const state=await mock(page,false);
  const other=await context.newPage();
  await mock(other,false);
  await other.goto('/post');
  await page.goto('/read/sample');
  await expect(page.locator('.article-title')).toBeVisible();
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>{release=resolve});
  await page.route('**/rest/v1/novels?*',async route=>{
    await gate;
    await route.fulfill({json:work}).catch(()=>{});
  },{times:1});
  try{
    const request=page.waitForRequest('**/rest/v1/novels?*');
    await resume(page);
    await request;
    state.hidden=true;
    await other.evaluate(()=>{
      const channel=new BroadcastChannel('ari-visibility-v1');
      channel.postMessage('refresh');channel.close();
    });
    await expect(page.getByText(/投稿が見つからないか/)).toBeVisible();
  }finally{release()}
  await page.waitForLoadState('networkidle');
  expect(await page.content()).not.toContain('合成本文');
  await expect(page.locator('#seo-jsonld')).toHaveCount(0);
});

test('管理画面の主見出しは権限確認後にだけフォーカスする',async({page})=>{
  const state=await mock(page,true);
  await page.goto('/');
  await expect(page.getByRole('link',{name:'新しい原稿'})).toBeVisible();
  let release!:()=>void;
  state.pause=new Promise(resolve=>release=resolve);
  try {
    await page.getByRole('link',{name:'管理者用'}).press('Enter');
    await expect.poll(()=>state.calls.filter(c=>c==='admin_users*').length).toBe(2);
    await expect(page.getByRole('heading',{name:'作品管理'})).toHaveCount(0);
  }finally{release()}
  await expect(page.getByRole('heading',{name:'作品管理'})).toBeFocused();
});

test('遷移中のフッタと見出しフォーカス',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  await mock(page,false,150);
  await page.addInitScript(()=>{
    const flashes=new Set<string>();
    Object.assign(window,{flashes});
    function frame(){
      const path=location.pathname;
      const ready=path==='/post'?'.post-form':path==='/read/sample'?'.article-title':'.classic-table';
      const footer=document.querySelector('.site-footer');
      if(footer?.getClientRects().length && !document.querySelector(ready)
        && footer.getBoundingClientRect().top<innerHeight) flashes.add(path);
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await page.goto('/');
  const row=page.locator('[data-home-work-href]').first();
  const inspect=()=>page.evaluate(()=>({
    headings:document.querySelectorAll('h1,[role=heading][aria-level="1"]').length,
    focus:document.activeElement?.tagName,
  }));
  await row.press('Enter');
  await expect(page.locator('.article-title')).toBeVisible();
  const read=await inspect();
  await expect(page.getByRole('heading',{level:1,name:/合成作品/})).toBeFocused();
  await expect(page.getByRole('heading',{level:2,name:'感想・批評'})).toBeVisible();
  await expect(page.getByRole('combobox',{name:'採点'})).toHaveAccessibleDescription(/採点しない場合/);
  await expect(page.locator('.site-footer')).toBeVisible();
  const trigger=page.locator('.reader-settings-link');
  await trigger.press('Enter');
  const help=page.getByRole('dialog',{name:'設定 / ヘルプ'});
  await expect(help).toBeVisible();
  await expect(help.locator(':focus')).toHaveCount(1);
  const close=help.getByRole('button',{name:'閉じる',exact:true});
  await close.focus();
  await expect(close).toBeInViewport();
  await close.press('Enter');
  await expect(trigger).toBeFocused();
  await page.goBack();
  await expect(row).toBeFocused();
  await page.getByText('新規投稿',{exact:true}).press('Enter');
  await expect(page.locator('.post-form')).toBeVisible();
  const post=await inspect();
  const flashes=await page.evaluate(()=>Array.from((window as Window & {flashes?:Set<string>}).flashes!));
  console.log('ROUTE',JSON.stringify({read,post,flashes}));
  expect(flashes).toEqual([]);
  expect(read).toEqual({headings:1,focus:'H1'});
  expect(post).toEqual({headings:1,focus:'H1'});
  await expect(page.getByRole('heading',{level:1,name:'新規投稿'})).toBeFocused();
  await expect(page.locator('.site-footer')).toBeVisible();
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await page.getByRole('button',{name:'投稿する',exact:true}).click();
  await expect(page.getByLabel('タイトル',{exact:true})).toBeFocused();
  await expect(page.getByLabel('タイトル',{exact:true})).toHaveAccessibleDescription('タイトルは必須です。');
});

test('再確認中は感想を外し、同じ入力欄にだけフォーカスを戻す',async({page})=>{
  const state=await mock(page,false,100);
  await page.goto('/read/sample');
  const box=page.getByRole('textbox',{name:'感想・批評'});
  await box.fill('未送信の感想');
  await page.waitForLoadState('networkidle');
  await box.evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(1,3));
  await resume(page);
  expect(await box.count()).toBe(0);
  await expect(box).toBeFocused();
  await expect(box).toHaveValue('未送信の感想');
  expect(await box.evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])).toEqual([1,3]);
  state.hidden=true;
  await resume(page);
  await expect(page.getByText(/投稿が見つからないか/)).toBeVisible();
  await expect(box).toHaveCount(0);
  await expect(page.getByRole('heading',{name:/合成作品/})).toHaveCount(0);
  expect(await page.content()).not.toContain('未送信の感想');
});

test('短時間の遷移と復帰で途中通知を点滅させない',async({page})=>{
  await page.setViewportSize({width:375,height:667});
  const state=await mock(page,false,50);
  await page.addInitScript(()=>{
    const seen=new Set<string>();
    Object.assign(window,{seen});
    function sample(){
      for(const line of document.body?.innerText.split('\n')??[]){
        const match=line.match(/作品一覧を読み込んでいます|読み込み中|下書きを確認中|表示権限を確認しています|全 ― 作品/);
        if(match)seen.add(match[0]);
      }
      requestAnimationFrame(sample);
    }
    requestAnimationFrame(sample);
  });
  await page.goto('/');
  const row=page.locator('[data-home-work-href]').first();
  await row.press('Enter');
  const body=page.getByText('合成本文',{exact:false}).first();
  await expect(body).toBeVisible();
  await page.waitForLoadState('networkidle');
  const next=page.waitForResponse(r=>r.url().includes('/novels?'));
  await resume(page);
  await next;
  await expect(body).toBeVisible();
  await page.goBack();
  await expect(row).toBeFocused();
  await page.getByText('新規投稿',{exact:true}).click();
  await expect(page.locator('textarea[maxlength="100000"]')).toBeVisible();
  const seen=await page.evaluate(()=>Array.from((window as Window & {seen?:Set<string>}).seen!));
  console.log('TRANSITIONS',seen,state.calls);
  expect(seen).toEqual([]);
});

test('遅い再確認では即座に本文を外し、待機表示から非表示へ移る',async({page})=>{
  const state=await mock(page,false);
  await page.goto('/read/sample');
  await expect(page.locator('.article-title')).toBeVisible();
  await page.waitForLoadState('networkidle');
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route('**/rest/v1/novels?*',async route=>{await gate;await route.fallback()});
  state.hidden=true;
  await resume(page);
  try{
    expect(await page.locator('.article-title').count()).toBe(0);
    await expect(page.getByText(/表示権限を確認しています/)).toBeVisible();
    const retry=page.getByRole('button',{name:'再確認'});
    await retry.focus();
    await resume(page);
    await expect(retry).toBeFocused();
    await expect(page.getByText('合成本文',{exact:false})).toHaveCount(0);
  }finally{release()}
  await expect(page.getByText(/投稿が見つからないか/)).toBeVisible();
  await expect(page.getByText(/表示権限を確認しています/)).toHaveCount(0);
});

if(process.env.ARI_PUBLIC_COST) test('公開通信計測',async({browser,baseURL})=>{
  test.setTimeout(150000);
  for(const signed of [false,true]) for(const [path,selector] of [
    ['/','#root [data-home-work-href]'],['/read/sample','.article-title'],
    ['/read/sample/v/1','.article-title'],['/admin','.admin-topbar button']
  ]) {
    if (!signed && path==='/admin') continue;
    for(let run=0;run<3;run++){
      const page=await browser.newPage({baseURL});
      const state=await mock(page,signed,50);
      await page.goto(path);
      const ms=await page.evaluate(async selector=>{
        for(let frame=0;frame<360;frame++){
          if(document.querySelector(selector)?.getClientRects().length) return Math.round(performance.now());
          await new Promise(requestAnimationFrame);
        }
        throw Error('display timeout '+selector);
      },selector);
      await page.waitForLoadState('networkidle');
      const initial=state.calls.splice(0);
      await resume(page);
      await page.waitForTimeout(850);
      console.log('COST',signed,path,ms,initial.join(','),state.calls.join(','));
      await page.close();
    }
  }
});
