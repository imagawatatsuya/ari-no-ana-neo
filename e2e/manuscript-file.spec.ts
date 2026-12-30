import {test,expect} from 'playwright/test';
import {readFileSync} from 'node:fs';

test('新規投稿で旧ファイルの解釈を選び、取消と全項目の往復を確認',async({page})=>{
  await page.goto('/post');
  const input=page.locator('.manuscript-file input'), body=page.getByLabel('本文',{exact:true});
  const file=(text:string,name='old.txt')=>input.setInputFiles({name,buffer:Buffer.from(text),mimeType:'text/plain'});
  await file('{}','invalid.json');
  await expect(page.locator('.manuscript-file [role=alert]')).toBeVisible();
  const meta={title:'試験',description:'副題',name:'作者',authorMessage:'解説',authorIndentMode:'none'};
  const content='　A B\n\n\t本文\n';
  await file(JSON.stringify(meta)+'\n\n'+content);
  await page.getByRole('button',{name:'キャンセル',exact:true}).click();
  await expect(body).toHaveValue('');
  await file(JSON.stringify(meta)+'\n\n'+content);
  page.once('dialog',d=>d.accept());
  await page.getByText('原稿情報と本文に分ける').click();
  await expect(body).toHaveValue(content);
  await expect(input).toHaveCount(0);
  const pending=page.waitForEvent('download');
  await page.getByText('原稿一式（JSON）',{exact:true}).click();
  expect(JSON.parse(readFileSync(await (await pending).path(),'utf8'))).toEqual({
    title:'試験',author:'作者',subtitle:'副題',authorMessage:'解説',authorIndentMode:'none',previewMode:'production',content});
});
