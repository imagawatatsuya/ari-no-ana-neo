import {test,expect} from 'playwright/test';
const area='textarea[maxlength="100000"]';
test('破損レコードと正常原稿を分離してコピーだけを救出',async ({page})=>{
  await page.goto('/post');
  await page.locator(area).fill('正常');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  await page.evaluate(()=>new Promise<void>(resolve=>{
    const q=indexedDB.open('ari-post-drafts-v2');
    q.onsuccess=()=>{
      const tx=q.result.transaction('drafts','readwrite');
      tx.objectStore('drafts').put({id:'bad',updated:Date.now()+100,fields:{body:'救出本文'}});
      tx.objectStore('drafts').put({id:'bad2',updated:Date.now()+200});
      tx.oncomplete=()=>resolve();
    };
  }));
  await page.reload();
  await expect(page.locator(area)).toHaveValue('正常');
  await page.getByText(/読み込めない下書きが2件/).click();
  await page.getByText('別の下書きとして救出').click();
  await expect(page.locator(area)).toHaveValue('救出本文');
  await expect(page.getByText('退避原稿の確認（2件）')).toBeVisible();
  await page.reload();
  await expect(page.getByText(/読み込めない下書きが2件/)).toBeVisible();
});
test('競合は保存停止・再開で解除されない',async ({page,context})=>{
  await page.goto('/post');
  await page.locator('.form-table input[type=text]').first().fill('架空');
  await page.locator(area).fill('旧版');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  const other=await context.newPage();
  await other.goto('/post');
  await expect(other.locator(area)).toHaveValue('旧版');
  await other.locator(area).fill('新版');
  await expect(page.getByText('別の原稿として保存',{exact:true})).toBeVisible();
  await page.getByRole('tab',{name:'プレビュー'}).click();
  for(const on of [true,false]){
    await page.getByLabel('この端末に保存しない').setChecked(on);
    await expect(page.getByRole('button',{name:'投稿する'})).toBeDisabled();
    await expect(page.getByText(/この端末に保存済み/)).toHaveCount(0);
  }
});
for(const hung of [true,false])test(hung?'無応答時の一時編集':'利用拒否時の一時投稿',async({page})=>{
  await page.addInitScript(h=>{
    if(h) Object.defineProperty(IDBFactory.prototype,'open',{value:()=>({})});
    else Object.defineProperty(window,'indexedDB',{get:()=>{throw new Error('blocked')}});
  },hung);
  await page.goto('/post');
  await expect(page.locator(area)).toBeVisible({timeout:9000});
  await page.locator('.form-table input[type=text]').first().fill('架空');
  await page.locator(area).fill('一時原稿');
  await page.getByRole('tab',{name:'プレビュー'}).click();
  page.on('dialog',d=>d.accept());
  await page.getByRole('button',{name:'投稿する'}).click();
  await expect(page.getByText('投稿が完了しました。')).toBeVisible();
});

test('通知なしでも停止後の旧版を送信しない', async ({page,context})=>{
  await context.addInitScript(()=>Object.defineProperty(window,'BroadcastChannel',{value:undefined}));
  await page.goto('/post');
  await page.locator('.form-table input[type=text]').first().fill('架空');
  await page.locator(area).fill('最初の版');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  const other=await context.newPage();
  await other.goto('/post');
  await expect(other.locator(area)).toHaveValue('最初の版');
  await other.locator(area).fill('変更した版');
  await expect(other.getByText(/この端末に保存済み/)).toBeVisible();
  await page.getByLabel('この端末に保存しない').check();
  await page.getByRole('tab',{name:'プレビュー'}).click();
  page.on('dialog',d=>d.accept());
  await page.getByRole('button',{name:'投稿する'}).click();
  await expect(page.getByRole('button',{name:'投稿する'})).toBeDisabled();
  await expect(page.getByText(/保存を再開し、最新版/)).toBeVisible();
});
