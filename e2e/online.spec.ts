import { test, expect } from 'playwright/test';
import './public-access';
import './draft-copy-devices';

test('online admin checks membership and clears hidden reads after logout', async ({ page }) => {
  let administrator = false;
  await page.context().route('http://127.0.0.1:54329/**', async (route) => {
    const url = new URL(route.request().url());
    if(url.pathname.endsWith('/rpc/admin_manuscript_key'))return route.fulfill({json:'a'.repeat(64)});
    if (url.pathname.endsWith('/token')) {
      const { email } = route.request().postDataJSON();
      administrator = email === 'admin@example.test';
      const id = administrator ? '00000000-0000-0000-0000-000000000001' : '00000000-0000-0000-0000-000000000002';
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = [btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), btoa(JSON.stringify({ sub: id, exp, role: 'authenticated' })), 'test-signature'].join('.');
      await route.fulfill({ json: { access_token: token, refresh_token: 'test-refresh', expires_in: 3600, token_type: 'bearer', user: { id, email, aud: 'authenticated', role: 'authenticated' } } });
    } else if (url.pathname.endsWith('/logout')) {
      administrator = false;
      await route.fulfill({ status: 204 });
    } else if (url.pathname.endsWith('/admin_users')) {
      await route.fulfill({ json: administrator ? { user_id: '00000000-0000-0000-0000-000000000001' } : null });
    } else if (url.pathname.endsWith('/novels') && url.searchParams.has('id')) {
      await route.fulfill(administrator ? { json: { id: 'hidden-1', title: '管理者だけの作品', body: '非表示本文', author: '作者', date: '2026-01-01T00:00:00Z', is_hidden: true, is_ryuseigai: false, view_count: 0 } } : { status: 406, json: { code: 'PGRST116', message: 'No rows' } });
    } else if (url.pathname.endsWith('/rpc/increment_novel_view')) {
      await route.fulfill({ status: 204 });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  await page.goto('/admin');
  await page.locator('input[type="email"]').fill('reader@example.test');
  await page.locator('input[type="password"]').fill('test-password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('管理者権限を確認できません');
  await expect(page.locator('input[type="email"]')).toBeVisible();
  await page.locator('input[type="email"]').fill('admin@example.test');
  await page.locator('input[type="password"]').fill('test-password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await expect(page.getByRole('button', { name: 'ログアウト', exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'アリの穴NEO', exact: true }).click();
  await page.getByRole('link',{name:/新しい原稿/}).click();
  await expect(page.locator('.admin-drafts textarea[aria-label=本文]')).toBeVisible();
  await expect(page.locator('input[type=password]')).toHaveCount(0);
  await expect(page.locator('.post-form')).toHaveCount(0);
  await page.getByRole('link', { name: 'アリの穴NEO', exact: true }).click();
  // Change route without reloading the application, so the cache stays in scope.
  await page.evaluate(() => { history.pushState({}, '', '/read/hidden-1'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('.article-title')).toHaveText('管理者だけの作品');
  await expect(page.locator('link[rel="canonical"], #seo-jsonld')).toHaveCount(0);
  expect(await page.locator('head').innerHTML()).not.toMatch(/管理者だけの作品|非表示本文/);
  const otherTab = await page.context().newPage();
  await otherTab.goto('/');
  await otherTab.getByRole('button', { name: 'ログアウト', exact: true }).click();
  await expect(page.locator('.article-title')).toHaveCount(0);
  await page.evaluate(() => { history.pushState({}, '', '/read/hidden-1'); window.dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.getByText('投稿が見つからないか、非表示に設定されています。', { exact: false })).toBeVisible();
  await expect(page.getByText('非表示本文', { exact: true })).toHaveCount(0);
  await otherTab.close();
});

test('online reader revalidates edits, comments and visibility across visits', async ({ page }) => {
  await page.clock.install();
  let title = '公開作品';
  let hidden = false;
  let isRyuseigai = false;
  let comments: Array<Record<string, unknown>> = [];
  let reads = 0, increments = 0;
  await page.route('http://127.0.0.1:54329/**', async (route) => {
    const url = new URL(route.request().url());
    if(url.pathname.endsWith('/rpc/admin_manuscript_key'))return route.fulfill({json:'a'.repeat(64)});
    const novel = { id: 'online-1', title, author: '作者', body: '公開本文です。', date: '2026-01-01T00:00:00Z', view_count: 0, is_hidden: false, is_ryuseigai: isRyuseigai, author_indent_mode: 'raw', author_message: null, description: null, trip: null };
    if (url.pathname.endsWith('/rpc/list_public_novels')) {
      await route.fulfill({ json: hidden ? [] : [{ ...novel, total_count: 1, comment_count: comments.length, vote_count: 0, vote_sum: 0 }] });
    } else if (url.pathname.endsWith('/rpc/increment_novel_view')) {
      if(route.request().method()==='POST') increments++;
      await route.fulfill({ status: 204 });
    } else if (url.pathname.endsWith('/novels')) {
      reads += 1;
      await route.fulfill(hidden ? { status: 406, json: { code: 'PGRST116', message: 'No rows' } } : { json: novel });
    } else if (url.pathname.endsWith('/comments')) {
      await route.fulfill({ json: comments });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  const directRead = await page.goto('/read/online-1?source=test');
  expect(await directRead!.text()).not.toContain('rel="canonical"');
  const canonical = page.locator('link[rel="canonical"]');
  const workUrl = 'https://ari.denmei.org/read/online-1';
  await expect(page.locator('.article-title')).toHaveText(title);
  await expect(canonical).toHaveAttribute('href', workUrl);
  await expect(page.locator('meta[property="og:url"]')).toHaveAttribute('content', workUrl);
  const article = JSON.parse((await page.locator('#seo-jsonld').textContent())!);
  expect(article.mainEntityOfPage['@id']).toBe(workUrl);
  await expect.poll(() => reads).toBeGreaterThan(0);
  await page.locator('.back-link').first().click();
  await expect(page.locator('.entry-title-link').first()).toBeVisible();
  await expect(canonical).toHaveAttribute('href', 'https://ari.denmei.org/');
  title = '他端末で編集した作品';
  comments = [{ id: 'new-comment', novel_id: 'online-1', name: '読者', text: '別の端末からの感想', date: '2026-01-02T00:00:00Z', vote: null }];
  await page.locator('.entry-title-link').first().click();
  await expect(page.locator('.article-title')).toHaveText(title);
  await expect(page.getByText('別の端末からの感想', { exact: true })).toBeVisible();
  // Wait for the second visit's actual POST before advancing the refresh clock.
  await expect.poll(()=>increments).toBe(2);
  const priorCount = increments;
  await page.locator('textarea').first().fill('未送信の感想');
  title = '開いたままの作品も更新';
  await page.clock.fastForward(30_000);
  await expect(page.locator('.article-title')).toHaveText(title);
  await expect(page.locator('textarea').first()).toHaveValue('未送信の感想');
  expect(increments).toBe(priorCount);
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
  await expect(page.locator('.article-title')).toHaveCount(0);
  expect(await page.content()).not.toContain(title);
  hidden = true;
  // Resuming a tab rechecks visibility even when an entry is still cached.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('.article-title')).toHaveCount(0);
  await expect(page.getByText('投稿が見つからないか、非表示に設定されています。', { exact: false })).toBeVisible();
  await expect(canonical).toHaveCount(0);

  hidden = false;
  isRyuseigai = true;
  await page.goto('/read/online-1');
  await expect(page).toHaveURL(/\/ryuseigai\/read\/online-1$/);
  await expect(page.locator('.article-title')).toHaveText(title);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nosnippet');
  await expect(page.locator('link[rel="canonical"], #seo-jsonld')).toHaveCount(0);
  await expect(page.locator('textarea')).toHaveCount(0);
  await expect(page.getByText('存在価値', { exact: true })).toHaveCount(0);
  await expect(page.getByText('別の端末からの感想', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: '← 流星垓へ戻る' }).first().click();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nosnippet');
  await expect(page.locator('.ryuseigai-entry')).toHaveCount(1);
  await expect(page.locator('.ryuseigai-entry-score')).toHaveCount(0);
});

test('the home exposes an early work link before React and reuses the RPC result after mounting', async ({ page }) => {
  let release = () => {};
  const hold = new Promise<void>((done) => { release = done; });
  let reads = 0;
  const title = '<img src=x onerror=alert(1)>';
  await page.route('**/assets/index-*.js', async (route) => {
    await hold;
    await route.continue();
  });
  await page.route('http://127.0.0.1:54329/**', async (route) => {
    if (new URL(route.request().url()).pathname.endsWith('/rpc/list_public_novels')) {
      reads++;
      expect(route.request().postDataJSON()).toEqual({ p_offset: 0, p_limit: 20, p_search: null, p_is_ryuseigai: false });
      await route.fulfill({ json: [{
        id: 'early-link', title, author: '作者', date: '2026-01-01T00:00:00Z',
        total_count: 1, comment_count: 0, vote_count: 0, vote_sum: 0, view_count: 0,
      }] });
    } else {
      await route.fulfill({ json: [] });
    }
  });
  await page.goto('/', { waitUntil: 'commit' });
  try {
    const early = page.locator('#fast-home-list a');
    await expect(early).toBeVisible();
    await expect(early).toHaveText(title);
    await expect(early).toHaveAttribute('href', '/read/early-link');
    await expect(early.locator('img')).toHaveCount(0);
    await early.focus();
  } finally { release(); }
  await expect(page.locator('#fast-home')).toHaveCount(0);
  const main = page.locator('.entry-title-link');
  await expect(main).toBeVisible();
  await expect(main).toHaveText(title);
  await expect(page.locator('[data-home-work-href="/read/early-link"]')).toBeFocused();
  expect(reads).toBe(1);
});

test('only the original administrator can resume an interrupted correction', async ({ page }) => {
  let account = 1;
  await page.context().route('http://127.0.0.1:54329/**', async route => {
    const url = new URL(route.request().url());
    if(url.pathname.endsWith('/rpc/admin_manuscript_key'))return route.fulfill({json:'a'.repeat(64)});
    const id = '00000000-0000-0000-0000-00000000000' + account;
    if (url.pathname.endsWith('/token')) {
      const exp = Math.floor(Date.now() / 1000) + 3600;
      const token = [btoa(JSON.stringify({ alg: 'HS256', typ: 'JWT' })), btoa(JSON.stringify({ sub: id, exp, role: 'authenticated' })), 'test-signature'].join('.');
      await route.fulfill({ json: { access_token: token, refresh_token: 'test-refresh', expires_in: 3600, token_type: 'bearer', user: { id, email: 'admin@example.test', aud: 'authenticated', role: 'authenticated' } } });
    } else if (url.pathname.endsWith('/admin_users')) {
      await route.fulfill({ json: { user_id: id } });
    } else if (url.pathname.endsWith('/logout')) {
      await route.fulfill({ status: 204 });
    } else if (url.pathname.endsWith('/rpc/admin_article_page')) {
      await route.fulfill({ json: { total:1, items:[{ revision:1, comment_count:0, id: 'n1', title: '対象作品', author: '作者', body: '本文', date: '2026-01-01T00:00:00Z', view_count: 0, is_hidden: false, is_ryuseigai: false }] } });
    } else await route.fulfill({ json: [] });
  });

  await page.goto('/admin');
  const login = async () => {
    await page.locator('input[type=email]').fill('admin@example.test');
    await page.locator('input[type=password]').fill('test-password');
    await page.getByRole('button', { name: 'ログイン', exact: true }).click();
    await expect(page.locator('.admin-table')).toBeVisible();
  };
  await login();
  const other = await page.context().newPage();
  await other.goto('/admin');
  const logout = async () => {
    await other.getByRole('button', {name:'ログアウト'}).click();
    await expect(page.locator('input[type=email]')).toBeVisible();
    await expect(page.locator('#admin-edit-body')).toHaveCount(0);
  };
  await page.getByRole('button', {name:'対象作品 を編集'}).click();
  await page.getByText('Xプロフィール（任意）',{exact:true}).click();
  const handle=page.getByLabel('Xアカウント名',{exact:true});
  const profile=page.getByLabel('プロフィールURL（自動生成）',{exact:true});
  await expect(handle).toHaveValue('');
  await expect(profile).toHaveValue('');
  await expect(profile).toHaveJSProperty('readOnly',true);
  await handle.fill('@home');
  await expect(profile).toHaveValue('');
  await expect(page.getByRole('button',{name:'更新する',exact:true})).toBeDisabled();
  await handle.fill('@abc');
  await expect(profile).toHaveValue('https://x.com/abc');
  await expect(page.getByRole('button',{name:'更新する',exact:true})).toBeEnabled();
  await page.getByRole('button',{name:'プレビュー',exact:true}).click();
  await expect(page.locator('.proof-page .author-info')).toContainText('作者（@abc）');
  await expect(page.locator('.proof-page .author-info a')).toHaveAttribute('href','https://x.com/abc');
  await page.getByRole('button',{name:'← 編集に戻る',exact:true}).first().click();
  await page.locator('.author-profile summary').click();
  await handle.clear();
  await expect(profile).toHaveValue('');
  await page.locator('#admin-edit-body').fill('未保存の入力');
  await page.locator('#admin-edit-body').evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(1,4));
  await expect(page.getByText('この端末に一時保存済み')).toBeVisible();
  const stored = await page.evaluate(() => new Promise<string>((resolve,reject) => {
    const db = indexedDB.open('ari-correction-recovery-v1');
    db.onerror = reject;
    db.onsuccess = () => {
      const all = db.result.transaction('drafts').objectStore('drafts').getAll();
      all.onsuccess = () => resolve(JSON.stringify([all.result,localStorage,sessionStorage]));
    };
  }));
  expect(stored).toContain('PGP MESSAGE');
  expect(stored).not.toContain('未保存の入力');
  expect(stored).not.toContain('only-for-test-recovery');
  await page.reload();
  await page.getByRole('button',{name:/内容を比較/}).click();
  await page.getByRole('button',{name:'編集を再開',exact:true}).click();
  await expect(page.locator('#admin-edit-body')).toHaveValue('未保存の入力');
  await expect.poll(()=>page.locator('#admin-edit-body').evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])).toEqual([1,4]);
  await expect(page.locator('.admin-edit-buttons').getByText('この端末に一時保存済み')).toBeInViewport();
  await logout();
  account = 2;
  await login();
  await expect(page.getByText('未保存の編集を再開')).toHaveCount(0);
  await logout();
  account = 1;
  await login();
  await page.getByText('未保存の編集を再開').click();
  await expect(page.locator('#admin-edit-body')).toHaveValue('未保存の入力');
});

test('failed admin save and state change retain the current data', async ({ page }) => {
  let writes = 0;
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
    } else if (url.pathname.endsWith('/rpc/admin_correct_novel') && method !== 'GET') {
      const payload = route.request().postDataJSON();
      if (payload.action === 'result') { await route.fulfill({ json: { done: false } }); return; }
      writes++;
      await route.fulfill({ status: 500, json: { message: 'test failure', code: 'TEST' } });
    } else if (url.pathname.endsWith('/rpc/admin_novel_mutate') && method !== 'GET') {
      writes++;
      await route.fulfill({ status: 500, json: { message: 'test failure', code: 'TEST' } });
    } else if (url.pathname.endsWith('/rpc/admin_article_page')) {
      await route.fulfill({ json: { total:1, items:[{ revision:1, comment_count:0, id: 'n1', title: '対象作品', author: '作者', body: '本文', date: '2026-01-01T00:00:00Z', view_count: 0, is_hidden: false, is_ryuseigai: false }] } });
    } else await route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await page.locator('input[type=email]').fill('admin@example.test');
  await page.locator('input[type=password]').fill('test-password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.getByRole('button', { name: '対象作品 を編集' }).click();
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('保持する変更');
  const update=page.getByRole('button',{name:'更新する',exact:true});
  await update.click();
  const dialog=page.getByRole('dialog');
  await dialog.getByText('変更箇所を確認').click();
  await expect(dialog.locator('pre')).toHaveText(['対象作品','保持する変更']);
  await page.keyboard.press('Escape');
  await expect(update).toBeFocused();
  expect(writes).toBe(0);
  await update.click();
  await page.getByRole('dialog').getByRole('button', { name: '更新する' }).click();
  const correction = page.getByRole('dialog');
  await expect(correction.getByRole('status')).toContainText('結果を確認できません');
  await expect(page.getByRole('textbox', { name: 'タイトル', exact: true })).toHaveValue('保持する変更');
  await correction.getByRole('button', { name: '更新結果を確認' }).click();
  await expect(correction.getByRole('status')).toContainText('更新の完了を確認できません');
  expect(writes).toBe(1);
  await page.getByRole('button', { name: '更新を再試行' }).click();
  await expect(correction.getByRole('status')).toContainText('結果を確認できません');
  await correction.getByRole('button',{name:'閉じる'}).click();
  await page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'キャンセル' }).click();
  await page.getByRole('button', { name: '対象作品 の操作' }).click();
  await page.getByRole('button', { name: '非表示にする' }).click();
  await expect(page.getByRole('alert')).toContainText('処理結果を確認できませんでした');
  await expect(page.locator('.admin-table tbody')).toContainText('対象作品');
  expect(writes).toBe(3);
});

for (const width of [390,1366]) test('delayed correction and failed refresh ' + width, async ({ page }) => {
  await page.setViewportSize({width,height:800});
  let unblock!: () => void;
  const paused = new Promise<void>(resolve => { unblock = resolve; });
  let fail = true;
  let backup = '', operation = '';
  let writes = 0;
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
    } else if (url.pathname.endsWith('/rpc/admin_correct_novel') && method !== 'GET') {
      const payload = route.request().postDataJSON();
      if (payload.action === 'restore') { await route.fulfill({ json: { ciphertext: backup } }); return; }
      if (payload.action === 'result') { await route.fulfill({ json: { done: false } }); return; }
      writes++; backup = payload.backup; operation = payload.operation_id;
      await paused;
      await route.fulfill({ json: { done: true } });
    } else if (url.pathname.endsWith('/rpc/admin_novel_mutate') && method !== 'GET') {
      writes++;
      await route.fulfill({ status: 500, json: { message: 'test failure', code: 'TEST' } });
    } else if (url.pathname.endsWith('/rpc/admin_article_page')) {
      if (writes && fail) { fail = false; await route.fulfill({ status:403, json:{} }); return; }
      await route.fulfill({ json: { total:1, items:[{ revision:1, comment_count:0, id: 'n1', title: writes ? '保持する変更' : '対象作品', author: '作者', body: '本文', date: '2026-01-01T00:00:00Z', view_count: 0, is_hidden: false, is_ryuseigai: false }] } });
    } else await route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await page.locator('input[type=email]').fill('admin@example.test');
  await page.locator('input[type=password]').fill('test-password');
  await page.getByRole('button', { name: 'ログイン', exact: true }).click();
  await page.getByRole('button', { name: '対象作品 を編集' }).click();
  await page.getByRole('textbox', { name: 'タイトル', exact: true }).fill('保持する変更');
  await page.getByRole('button', { name: '更新する' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '更新する' }).click();
  await expect.poll(() => writes).toBe(1);
  await expect(page.locator('#admin-edit-body')).toBeDisabled();
  await expect(page.getByRole('button',{name:'キャンセル'})).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button',{name:'＋ 新しい原稿'}).evaluate(el=>(el as HTMLButtonElement).click());
  await expect(page.locator('#admin-edit-body')).toBeVisible();
  unblock();
  await expect(page.getByText(/更新済みです/)).toBeVisible();
  await expect(page.locator('#admin-edit-body')).toBeDisabled();
  await page.getByRole('dialog').getByRole('button',{name:'一覧を再取得'}).click();
  await expect(page.locator('#admin-edit-body')).toHaveCount(0);
  expect(writes).toBe(1);
  await page.getByRole('button', { name: '保持する変更 を編集' }).click();
  await page.locator('#admin-edit-body').fill('消さない');
  await page.getByText('更新前の記事を復元').click();
  await page.getByLabel('記事 ID').fill('n1');
  await page.getByLabel('操作番号').fill(operation);
  page.once('dialog', d => d.dismiss());
  await page.getByRole('button',{name:'復元候補を開く'}).click();
  await expect(page.getByText('現在の編集内容を保持しました。')).toBeVisible();
  await expect(page.locator('#admin-edit-body')).toHaveValue('消さない');
  page.once('dialog', d => d.accept());
  await page.getByRole('button',{name:'復元候補を開く'}).click();
  await expect(page.locator('#admin-edit-body')).toHaveValue('本文');
  expect(writes).toBe(1);
});


for (const scenario of ['publish','autosave',375,1366,'resume375','resume1366','new','stale','same','active','lostCreate','trash','published',
  'copyLost','copyEdited','copyMissing','copyMismatch',
  'copyReload','copyClosed','copyReloadMissing','copyReloadEdited','copyReloadMismatch','copyStorage',
  'copyReloadUpdate','copyOtherTab',
  'retryCreate','retryEdited','retryStale','retryMismatch','retryMissing','retryRace',
  'retryTwice','retryTriple','retryNotCommitted','retryDifferent','retryRaceTwice','retryGone',
  'retryLateInsert','retryLateUpdate'] as const) test(
  typeof scenario === 'string' && scenario !== 'publish' && scenario !== 'autosave' ? '原稿の自動復旧と施錠 '+scenario :
  typeof scenario === 'number' ? '管理者プレビューとX入力中の自動保存 '+scenario :
  scenario === 'autosave' ? '自動保存の応答待ちでも入力と再プレビュー位置を保持する' : '管理者原稿の退避・競合・移動と公開結果の照合', async ({ page }) => {
  const autosave = scenario === 'autosave';
  const retryCreate = typeof scenario === 'string' && scenario.startsWith('retry');
  const copying = typeof scenario === 'string' && scenario.startsWith('copy');
  const repeated = scenario==='retryTwice' || scenario==='retryTriple' || scenario==='retryNotCommitted' ||
    scenario==='retryDifferent' || scenario==='retryRaceTwice' || scenario==='retryGone';
  const lateCreate = scenario==='retryRace' || scenario==='retryRaceTwice' || scenario==='retryLateInsert';
  const writes: {action:string; draft_id:string; expected_revision:number|null}[] = [];
  let denied = false, dialogs = 0;
  if (scenario === 'resume375') {
    await page.setViewportSize({width:375,height:667});
    await page.emulateMedia({colorScheme:'dark'});
  } else if (scenario === 'resume1366') await page.setViewportSize({width:1366,height:850});
  if (typeof scenario === 'number') {
    await page.setViewportSize({width:scenario,height:scenario===375?667:850});
    await page.emulateMedia({colorScheme:scenario===375?'dark':'light'});
  }
  test.setTimeout(100000);
  let check = '', fail = false, conflict = false, published = '', publications = 0;
  let saved: { id: string; body: string; label: string; revision: number; trashedAt?: string } | undefined;
  let firstRevision: typeof saved;
  let original: typeof saved;
  let moved = 0;
  let oldest = '';
  let delaySave: (()=>Promise<void>) | undefined;
  let lost = '';
  let retryId = '';
  let attempts = 0;
  page.on('dialog', d => {dialogs++;void d.accept();});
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
    } else if (url.pathname.endsWith('/rpc/admin_article_page')) {
      return route.fulfill({json:{total:0,items:[]}});
    } else if (url.pathname.endsWith('/rpc/admin_draft_action') && method === 'POST') {
      const a = route.request().postDataJSON();
      const reply = (json: unknown) => route.fulfill({ json });
      switch (a.action) {
        case 'key_register': check = a.encrypted_body; return reply({ ciphertext: check });
        case 'key_check': if(denied)return route.fulfill({status:403,json:{code:'42501'}}); return reply(check ? { ciphertext: check } : null);
        case 'list': return reply([...(original ? [original] : []), ...(saved ? [saved] : []), { id: 'broken', label: 'invalid', revision: 1 }]);
        case 'history': return reply(Array.from({length:10},(_,i)=>({revision:10-i,savedAt:'2026-01-01'})));
        case 'revision': return oldest && a.restore_revision === 1 ? reply({body:oldest}) : route.abort();
        case 'create':
        case 'save':
        case 'autosave':
          if (copying && saved && !original && a.action==='create') {
            original=saved;
            saved=undefined;
          }
          if (retryCreate || (copying && original)) {
            writes.push({action:a.action,draft_id:a.draft_id,expected_revision:a.expected_revision});
            if ((scenario==='copyMissing'||scenario==='copyReloadMissing') && writes.length===1) return route.abort();
            if (scenario==='retryMissing' && writes.length===1) return route.abort();
            if (scenario==='retryNotCommitted' && writes.length===2) return route.abort();
            // The earlier request committed after GET. The conflict response is lost too.
            if ((scenario==='retryLateInsert' && writes.length===2) ||
                (scenario==='retryLateUpdate' && writes.length===3)) return route.abort();
            if (a.action==='create' && saved?.id===a.draft_id)
              return route.fulfill({status:409,json:{code:'23505',message:'duplicate key'}});
            if (a.action!=='create' && (saved?.id!==a.draft_id || saved?.revision!==a.expected_revision))
              return route.fulfill({status:409,json:{code:'40001',message:'revision_conflict'}});
          }
          if (a.action==='autosave') await delaySave?.();
          if (fail) return route.fulfill({ status: 403, json: { message: 'denied' } });
          saved = { id: a.draft_id, label: a.encrypted_label, body: a.encrypted_body, revision: (saved?.revision ?? 0)+1 };
          if (scenario==='copyClosed' && writes.length===1) return; // close while the reply is outstanding
          if (scenario==='copyReloadUpdate' && writes.length===2) return route.abort();
          if (copying && writes.length===1) return route.abort();
          if (scenario==='retryLateUpdate' && writes.length===1) firstRevision = saved;
          if (scenario==='retryLateUpdate' && writes.length===2) return route.abort();
          if ((scenario==='lostCreate' && saved.revision===1) || (retryCreate && writes.length===1)) return route.abort();
          if (repeated && (writes.length===(lateCreate?3:2) || (scenario==='retryTriple' && writes.length===3))) return route.abort();
          if (saved.revision === 1) oldest = saved.body;
          else oldest = '';
          return reply(saved);
        case 'get':
          if (copying && original?.id===a.draft_id) return reply(original);
          if (copying && !saved) return route.fulfill({status:403,json:{code:'42501',message:'missing'}});
          if (scenario==='retryLateUpdate' && writes.length===2) return reply(firstRevision);
          if (retryCreate && (!saved || saved.id!==a.draft_id || (lateCreate && writes.length===1)))
            return route.fulfill({status:403,json:{code:'42501',message:'missing'}});
          return reply(saved);
        case 'trash': moved = a.expected_revision; saved!.revision++; saved!.trashedAt = '2026-01-01'; return reply(saved);
        case 'restore': saved!.revision++; saved!.trashedAt = undefined; return reply(saved);
        case 'result': return reply(published && a.operation_id === published ? { novelId: 'published' } : null);
        case 'publish':
          if (conflict) return route.fulfill({ status: 409, json: { code: '40001', message: 'revision_conflict' } });
          attempts++;
          if (!lost) { lost = a.operation_id; return route.abort(); }
          retryId = a.operation_id;
          publications++; published = a.operation_id;
          return route.abort();
      }
      return route.fulfill({ status: 400, json: {} });
    } else await route.fulfill({ json: [] });
  });
  await page.goto('/admin');
  await page.locator('input[type=email]').fill('admin@example.test');
  await page.locator('input[type=password]').fill('test-password');
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await button('ログイン').click();
  const unlock = async () => {
    await expect(page.locator('input[type=password]')).toHaveCount(0);
    await expect(button('下書き保存')).toBeEnabled({ timeout: 15000 });
  };
  await button('＋ 新しい原稿').click();
  await unlock();
  await expect(button(scenario===375||scenario==='resume375'?'‹ 原稿一覧':'履歴から救出')).toBeVisible();
  const body = page.locator('.admin-drafts textarea[aria-label="本文"]');
  await page.getByLabel('タイトル', { exact: true }).fill('合成原稿');
  await page.getByLabel('作者名', { exact: true }).fill('合成作者');
  if (typeof scenario === 'string' && scenario !== 'publish' && !autosave) {
    const visibility = (hidden:boolean) => page.evaluate(hidden=>{
      Object.defineProperty(document,'hidden',{configurable:true,value:hidden});
      document.dispatchEvent(new Event('visibilitychange'));
    },hidden);
    const state = page.locator('.draft-state');
    const lock = button('施錠する');
    const reopen = button('原稿を開く');
    if (scenario!=='new' && scenario!=='lostCreate' && !retryCreate) {
      await body.fill('架空の初稿');
      await button('下書き保存').click();
      await expect(state).toContainText('保存済み');
    }
    if (copying) {
      const copy=button('別の下書きとして保存');
      const other=scenario==='copyOtherTab' ? await page.context().newPage() : undefined;
      if (other) {
        other.on('dialog',d=>void d.accept());
        await other.goto('/admin?draft=new');
        await other.locator('.draft-choice').first().click();
        await expect(other.getByRole('button',{name:'別の下書きとして保存'})).toBeEnabled();
        await page.bringToFront();
      }
      if (scenario==='copyStorage') {
        await page.evaluate(()=>{
          const open=IDBFactory.prototype.open;
          IDBFactory.prototype.open=function(name,version){
            if(name.includes('ari-draft-copy')) throw Error('unavailable');
            return open.call(this,name,version);
          };
        });
        await copy.click();
        await expect(copy).toBeEnabled();
        expect(writes).toHaveLength(0);
        await expect(state).toContainText('複製記録');
        return;
      }
      if (scenario==='copyReloadEdited') await body.fill('複製だけの編集');
      await copy.click();
      // The unrelated, unreadable fixture is also a possible legacy copy.
      await expect(page.getByRole('group',{name:'複製元を確認できない下書き'})).toContainText('復号できません');
      expect(writes).toHaveLength(0);
      await button('もう1件複製する').click();
      if (other) {
        await expect(copy).toBeEnabled();
        await other.bringToFront();
        await other.locator('.admin-drafts textarea[aria-label="本文"]').fill('別タブの独立した編集');
        await expect(other.locator('.draft-state')).toContainText('複製記録',{timeout:12000});
        expect(writes).toHaveLength(1);
        await other.getByRole('button',{name:'別の下書きとして保存'}).click();
        await expect(other.getByRole('button',{name:'別の下書きとして保存'})).toBeEnabled();
        await expect(other.locator('.draft-state')).toContainText('複製記録');
        expect(writes).toHaveLength(1);
        await other.close();
        return;
      }
      if (scenario==='copyClosed'||scenario.startsWith('copyReload')) {
        await expect.poll(()=>writes.length).toBe(1);
        const id=writes[0].draft_id;
        const context=page.context();
        let next=page;
        if (scenario==='copyClosed') {
          await page.close();
          next=await context.newPage();
          next.on('dialog',d=>void d.accept());
          await next.goto('/admin?draft=new');
        } else {
          await expect(copy).toBeEnabled();
          if (scenario==='copyReloadUpdate') {
            await body.fill('応答が消えた更新');
            await copy.click();
            await expect(copy).toBeEnabled();
            expect(writes).toHaveLength(2);
          }
          if (scenario==='copyReloadMismatch') saved!.body='different';
          await page.reload();
          const enter=button('＋ 新しい原稿');
          if (!page.url().includes('draft=new')) await enter.click();
        }
        const retry=next.getByRole('button',{name:'別の下書きとして保存',exact:true});
        await expect(next.getByRole('button',{name:'下書き保存',exact:true})).toBeEnabled({timeout:15000});
        if (!await retry.count()) await next.getByRole('button',{name:/複製元を開く/}).click();
        const status=next.locator('.draft-state');
        await expect(status).toContainText('複製の保存結果が未確認');
        if (scenario==='copyReloadEdited') {
          await next.waitForTimeout(5500); // A restored edit must not autosave to the source.
          await expect(status).toContainText('複製の保存結果が未確認');
        }
        const records=()=>next.evaluate(async()=>{
          const req=indexedDB.open('ari-draft-copy-v1');
          const db=await new Promise<IDBDatabase>((resolve,reject)=>{
            req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);
          });
          const all=db.transaction('drafts').objectStore('drafts').getAll();
          db.close();
          return new Promise<string[]>((resolve,reject)=>{
            all.onsuccess=()=>resolve(all.result.map(row=>JSON.stringify(row)));all.onerror=()=>reject(all.error);
          });
        });
        const rows=await records();
        expect(rows).toHaveLength(1);
        expect(rows[0]).not.toMatch(/合成原稿|架空の初稿|複製だけの編集|応答が消えた更新/);
        expect(rows[0]).not.toContain(id);
        const updated=scenario==='copyReloadUpdate';
        expect(writes).toHaveLength(updated?2:1);
        await retry.click();
        await expect(retry).toBeEnabled();
        const create={action:'create',draft_id:id,expected_revision:null};
        expect(writes).toEqual(scenario==='copyReloadMissing'?[create,create]:
          updated?[create,{action:'save',draft_id:id,expected_revision:1}]:[create]);
        if (scenario==='copyReloadMismatch') {
          await expect(status).toContainText('上書きせず');
          expect(await records()).toEqual(rows);
          return;
        }
        await expect(status).toContainText('保存済み');
        expect(await records()).toHaveLength(0);
        await expect(status).not.toContainText('複製の保存結果が未確認');
        const editor=next.locator('.admin-drafts textarea[aria-label="本文"]');
        await expect(editor).toHaveValue(scenario==='copyReloadEdited'?'複製だけの編集':updated?'応答が消えた更新':'架空の初稿');
        await editor.fill('再開後の追記');
        await next.getByRole('button',{name:'下書き保存',exact:true}).click();
        await expect(status).toContainText('保存済み');
        expect(writes[writes.length-1]).toEqual({action:'save',draft_id:id,expected_revision:updated?2:1});
        return;
      }
      await expect(copy).toBeEnabled();
      expect(writes).toHaveLength(1);
      const id=writes[0].draft_id;
      expect(id).not.toBe(original!.id);
      if (scenario==='copyEdited') {
        await body.fill('複製後の追記');
        await expect(state).toContainText('「別の下書きとして保存」で再試行');
        await page.waitForTimeout(5500); // Cross the 5s autosave deadline.
        expect(writes).toHaveLength(1);
      }
      if (scenario==='copyMismatch') saved!.body='different';
      await copy.click();
      await expect(copy).toBeEnabled();
      const create={action:'create',draft_id:id,expected_revision:null};
      expect(writes).toEqual(scenario==='copyMissing' ? [create,create] :
        scenario==='copyEdited' ? [create,{action:'save',draft_id:id,expected_revision:1}] : [create]);
      await expect(body).toHaveValue(scenario==='copyEdited'?'複製後の追記':'架空の初稿');
      if (scenario==='copyMismatch') {
        await expect(state).toContainText('上書きせず');
      } else {
        await expect(state).toContainText('保存済み');
        await body.fill('複製の次の編集');
        await button('下書き保存').click();
        await expect(state).toContainText('保存済み');
        expect(writes[writes.length-1]).toEqual({action:'save',draft_id:id,expected_revision:scenario==='copyEdited'?2:1});
      }
      return;
    }
    const text = scenario==='same'?'架空の初稿':'未保存の追記';
    await body.fill('編集途中');
    await body.fill(text);
    await expect(state).toContainText('端末に暗号化して退避済み');
    if (scenario==='lostCreate' || retryCreate) {
      await button('下書き保存').click();
      await expect(state).toContainText('自動保存を一時停止');
    }
    if (retryCreate) {
      const id = writes[0].draft_id;
      const edited = repeated || scenario==='retryEdited' || scenario==='retryStale' || scenario==='retryMismatch' || lateCreate || scenario==='retryLateUpdate';
      if (edited) await body.fill('応答消失後の追記');
      if (scenario==='retryStale') saved!.revision++;
      if (scenario==='retryMismatch') saved!.body = 'different';
      await button('下書き保存').click();
      if (scenario==='retryLateUpdate') {
        await expect(state).toContainText('自動保存を一時停止');
        await body.fill('さらに追記');
        await button('下書き保存').click();
      }
      if (scenario==='retryLateInsert' || scenario==='retryLateUpdate') {
        await expect(state).toContainText('自動保存を一時停止');
        await button('下書き保存').click();
      }
      if (repeated) {
        await expect(state).toContainText('自動保存を一時停止');
        expect(saved?.revision).toBe(scenario==='retryNotCommitted'?1:2);
        if (scenario==='retryDifferent') saved!.label = 'different';
        if (scenario==='retryGone') saved = undefined;
        if (scenario==='retryTriple') await body.fill('さらに追記');
        await button('下書き保存').click();
        if (scenario==='retryDifferent' || scenario==='retryGone') {
          await expect(state).toContainText('未保存の変更');
          await expect(button('下書き保存')).toBeEnabled();
          await expect(state).toContainText('自動保存を一時停止');
          await expect(body).toHaveValue('応答消失後の追記');
          expect(writes).toHaveLength(2);
          return;
        }
        if (scenario==='retryTriple') {
          await expect(state).toContainText('自動保存を一時停止');
          expect(saved?.revision).toBe(3);
          await button('下書き保存').click();
        }
      }
      if (scenario==='retryStale' || scenario==='retryMismatch') {
        await expect(state).toContainText('上書きせず');
        await expect(state).toContainText('未保存の変更');
        await expect(body).toHaveValue('応答消失後の追記');
        expect(writes).toHaveLength(1);
        return;
      }
      await expect(state).toContainText('保存済み');
      await expect(state).not.toContainText('未保存の変更');
      const create = {action:'create',draft_id:id,expected_revision:null};
      const creates = scenario==='retryMissing' || lateCreate ? [create,create] : [create];
      const revisions = scenario==='retryLateUpdate' ? [1,1,2] : scenario==='retryTriple' ? [1,2] : scenario==='retryNotCommitted' ? [1,1] : edited ? [1] : [];
      expect(writes).toEqual([...creates,...revisions.map(expected_revision=>({action:'save',draft_id:id,expected_revision}))]);
      const third = scenario==='retryTriple' || scenario==='retryLateUpdate';
      expect(saved?.revision).toBe(third ? 3 : edited ? 2 : 1);
      await button('作品管理').click();
      await page.locator('.private-index button').filter({hasText:'合成原稿'}).click();
      await expect(body).toHaveValue(third ? 'さらに追記' : edited ? '応答消失後の追記' : text);
      return;
    }
    if (scenario==='active') {
      const other = await page.context().newPage();
      await other.goto('/admin?draft=new');
      await expect(other.getByRole('button',{name:'内容を比較'})).toBeVisible();
      await expect(other.locator('.admin-drafts textarea[aria-label="本文"]')).toHaveValue('');
      await other.close();
      return;
    }
    if (scenario==='resume375'||scenario==='resume1366') {
      await body.focus();
      await body.evaluate((el:HTMLTextAreaElement)=>el.setSelectionRange(1,3));
      await visibility(true);
      await expect(body).toBeHidden();
      await visibility(false);
      await expect(body).toHaveValue(text);
      await expect(body).toBeFocused();
      expect(await body.evaluate((el:HTMLTextAreaElement)=>[el.selectionStart,el.selectionEnd])).toEqual([1,3]);
      await button('プレビュー').click();
      await visibility(true);
      await expect(page.locator('.draft-proof')).toBeHidden();
      await visibility(false);
      await expect(page.locator('.draft-proof')).toBeVisible();
      await button('← 編集に戻る').first().click();
      await visibility(true);
      await page.clock.setFixedTime(new Date(Date.now()+31*60000));
      await visibility(false);
      await expect(reopen).toBeVisible();
    } else {
      await lock.click();
      if (scenario==='stale') saved!.revision++;
      if (scenario==='trash') saved!.trashedAt = '2026-01-01';
      if (scenario==='published') Object.assign(saved!,{publishedId:'published'});
    }
    await reopen.click();
    if (scenario==='stale'||scenario==='trash'||scenario==='published') {
      if (scenario!=='stale') await button('内容を比較').click();
      await expect(page.locator('.draft-compare')).toContainText(text);
      await expect(page.getByText(/元の原稿を変更せず/)).toBeVisible();
      await expect(button('新しい下書きとして復旧')).toHaveCount(0);
      expect(saved?.revision).toBe(scenario==='stale'?2:1);
      return;
    }
    await expect(body).toHaveValue(text);
    await expect(button('内容を比較')).toHaveCount(0);
    if (scenario==='same'||scenario==='lostCreate') {
      await expect(state).toContainText('保存済みの原稿');
      await page.waitForTimeout(5500);
      expect(saved?.revision).toBe(1);
      return;
    }
    await expect(state).toContainText('復旧しました');
    await expect.poll(()=>saved?.revision,{timeout:15000}).toBe(scenario==='new'?1:2);
    await expect(state).toContainText('保存済み');
    expect(dialogs).toBe(0);
    expect(saved?.body).not.toContain(text);
    if (scenario==='new') return;
    await page.getByText('復旧前と比較',{exact:true}).click();
    await expect(page.locator('.draft-compare')).toContainText('架空の初稿');
    await button('復旧前に戻す').click();
    await expect(body).toHaveValue('架空の初稿');
    await button('復元を取り消す').click();
    await expect(body).toHaveValue(text);
    await visibility(true);
    denied=true;
    await visibility(false);
    await expect(reopen).toBeVisible();
    await expect(body).toHaveCount(0);
    return;
  }
  if (typeof scenario === 'number') {
    const info = page.locator('.proof-page .author-info');
    const back = button('← 編集に戻る').first();
    await body.fill('架空の本文');
    await page.locator('.draft-meta summary').click();
    await page.getByLabel('作者メッセージ',{exact:true}).fill('前書き\n後書き');
    await button('プレビュー').click();
    await expect(info).toContainText('合成作者');
    await expect(info).toContainText('前書き\n後書き');
    await expect(info.locator('a')).toHaveCount(0);
    await back.click();
    await page.locator('.author-profile summary').click();
    const handle = page.getByLabel('Xアカウント名',{exact:true});
    await handle.fill('@home');
    await button('プレビュー').click();
    await button('公開する').click();
    await expect(info.getByRole('alert')).toContainText('Xアカウント名');
    await expect(info.locator('a')).toHaveCount(0);
    await expect(button('一般公開する')).toHaveCount(0);
    await expect(page.locator('.draft-state')).not.toContainText('自動保存を一時停止');
    await expect.poll(()=>saved?.revision,{timeout:15000}).toBe(1);
    expect(saved?.body).not.toContain('@home');
    await back.click();
    await page.locator('.author-profile summary').click();
    await handle.fill('@Ab_c');
    await expect(page.getByLabel('プロフィールURL（自動生成）')).toHaveValue('https://x.com/Ab_c');
    await button('プレビュー').click();
    await expect(info).toContainText('合成作者（@Ab_c）');
    await expect(info.getByRole('alert')).toHaveCount(0);
    const link = info.getByRole('link',{name:'@Ab_c のXプロフィール（新しいタブで開く）'});
    await expect(link).toHaveAttribute('rel','noopener noreferrer');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
    await page.context().route('https://x.com/**',route=>route.fulfill({body:'fixture'}));
    const popup = page.waitForEvent('popup');
    await link.click();
    const tab = await popup;
    await expect(tab).toHaveURL('https://x.com/Ab_c');
    await expect(tab.locator('body')).toContainText('fixture');
    await tab.close();
    await page.bringToFront();
    await expect(info).toBeVisible();
    await expect(info).toContainText('合成作者（@Ab_c）');
    await expect.poll(()=>saved?.revision,{timeout:15000}).toBe(2);
    expect(attempts).toBe(0);
    await back.click();
    const {sealManaged,unsealDraft} = await import('../lib/adminDraftCrypto');
    const context = JSON.stringify(['ari-draft-v1','00000000-0000-0000-0000-000000000001',saved!.id,'body']);
    const key = 'a'.repeat(64);
    const fields = await unsealDraft<Record<string,string>>(saved!.body,key,context);
    expect(fields).toMatchObject({xHandle:'@Ab_c',xUrl:'https://x.com/Ab_c'});
    oldest = await sealManaged({...fields,xUrl:scenario===375?'':'https://x.com/other'},key,context);
    await button('履歴').click();
    await button('編集欄に復元').last().click();
    await expect(button('復元を取り消す')).toBeEnabled();
    await page.locator('.author-profile summary').click();
    await expect(handle).toHaveAttribute('aria-invalid','true');
    await button('入力した名前からURLを再生成').click();
    await expect(page.getByLabel('プロフィールURL（自動生成）')).toHaveValue('https://x.com/Ab_c');
    await button('復元を取り消す').click();
    expect(saved?.revision).toBe(2);
    return;
  }
  if(!autosave){
    await page.locator('.author-profile summary').click();
    await page.getByLabel('Xアカウント名',{exact:true}).fill('@abc');
    await expect(page.getByLabel('プロフィールURL（自動生成）')).toHaveValue('https://x.com/abc');
    await page.locator('.author-profile summary').click();
    await page.locator('.draft-meta summary').click();
    const message=page.getByLabel('作者メッセージ',{exact:true});
    await message.fill('前書き\n後書き');
    await message.press('End');
    await message.press('x');
    await expect(message).toHaveValue('前書き\n後書きx');
    await page.locator('.draft-meta summary').click();
  }
  await body.fill('非公開テスト');
  await button('下書き保存').click();
  await expect(button('ごみ箱へ')).toBeEnabled();
  if(autosave){
    const near = button('本文の近くからプレビュー');
    let release!:()=>void;
    const blocked=new Promise<void>(resolve=>{release=resolve;});
    let requested=false;
    delaySave=()=>{requested=true;return blocked;};
    await body.focus();
    await expect(near).toBeVisible();
    await body.dispatchEvent('compositionstart');
    await expect(near).toBeHidden();
    await body.dispatchEvent('compositionend');
    await body.press('End');
    await body.press('X');
    await expect.poll(()=>requested,{timeout:15000}).toBe(true);
    await expect(page.locator('.draft-state')).toContainText('サーバーに保存中…');
    await expect(page.locator('.draft-state')).not.toContainText('処理中…');
    await expect(body).toBeFocused();
    await body.press('Y');
    await expect(body).toHaveValue('非公開テストXY');
    await expect(near).toBeEnabled();
    await expect(page.locator('.admin-drafts')).toContainText('端末に暗号化して退避済み');
    release();
    await expect(button('下書き保存')).toBeEnabled();
    await expect(body).toBeFocused();
    await expect(near).toBeVisible();
    await expect(page.locator('.draft-state')).toContainText('未保存の変更');
    await expect.poll(()=>saved?.revision,{timeout:15000}).toBe(3);
    await expect(button('下書き保存')).toBeEnabled();
    await expect(body).toBeFocused();
    await near.click();
    await expect(page.locator('.article-paragraphs')).toContainText('非公開テストXY');
    await button('作品管理').click();
    await page.locator('.private-index button').filter({hasText:'合成原稿'}).click();
    await expect(body).toHaveValue('非公開テストXY');
    return;
  }
  await body.fill('復元前の編集中の原稿');
  await button('履歴').click();
  fail = true;
  await button('編集欄に復元').last().click();
  await expect(page.getByText(/自動保存を一時停止/)).toBeVisible();
  await expect(body).toHaveValue('復元前の編集中の原稿');
  await expect(button('復元を取り消す')).toHaveCount(0);
  expect(saved?.revision).toBe(1);
  fail = false;
  await button('編集欄に復元').last().click();
  await expect(button('復元を取り消す')).toBeEnabled({timeout:15000});
  await expect(body).toHaveValue('非公開テスト');
  await expect(button('公開する')).toHaveCount(0);
  await page.waitForTimeout(5500);
  expect(saved?.revision).toBe(2);
  await button('復元を取り消す').click();
  await expect(body).toHaveValue('復元前の編集中の原稿');
  await body.fill('未保存テスト');
  fail = true;
  await button('ごみ箱へ').click();
  await expect(page.getByText(/自動保存を一時停止/)).toBeVisible();
  expect(moved).toBe(0);
  await expect(body).toHaveValue('未保存テスト');
  const rescue=page.waitForEvent('download');
  await button('暗号化して救出').click();
  const file=await rescue;
  expect(file.suggestedFilename()).toMatch(/^ari-rescue-[a-f0-9-]+\.asc$/);
  await expect(button('救出ファイルを開く')).toBeDisabled();
  await button('施錠する').click();
  await expect(page.getByText(/端末に暗号化して退避済み/)).toBeVisible();
  const stored = await page.evaluate(async () => {
    const req = indexedDB.open('ari-admin-recovery-v1');
    return new Promise<string>((resolve) => {
      req.onsuccess = () => {
        const all = req.result.transaction('drafts').objectStore('drafts').getAll();
        all.onsuccess = () => resolve(JSON.stringify([all.result, localStorage, sessionStorage]));
      };
    });
  });
  expect(stored).toContain('PGP MESSAGE');
  expect(stored).not.toMatch(/未保存テスト|合成原稿|synthetic-only/);
  await page.reload();
  await button('＋ 新しい原稿').click();
  await unlock();
  await expect(button('内容を比較')).toHaveCount(3);
  for (const compare of await button('内容を比較').all()) {
    await compare.click();
    await expect(compare).toBeEnabled();
    if (await page.locator('.draft-compare').getByText('未保存テスト',{exact:false}).count()) break;
  }
  await expect(page.locator('.draft-compare')).toContainText('未保存テスト');
  await expect(button('新しい下書きとして復旧')).toBeVisible();
  await button('続きを編集する').click();
  await expect(body).toHaveValue('未保存テスト');
  fail = false;
  await button('ごみ箱へ').click();
  await expect(button('元に戻す')).toBeEnabled();
  expect(moved).toBe(3);
  await button('元に戻す').click();
  await button('編集').click();
  await expect(body).toHaveValue('未保存テスト');
  await expect(page.locator('.author-profile summary')).toContainText('@abc');
  conflict = true;
  await button('公開する').click();
  await expect(page.locator('.draft-confirm a')).toHaveAttribute('href','https://x.com/abc');
  await button('一般公開する').click();
  await expect(body).toBeEnabled();
  await expect(page.locator('.draft-compare')).toBeVisible();
  conflict = false;
  await button('別の下書きとして保存').click();
  await expect(page.getByRole('group',{name:'複製元を確認できない下書き'})).toContainText('復号できません');
  await button('もう1件複製する').click();
  await button('公開する').click();
  await button('一般公開する').click();
  await button('公開結果を確認').click();
  await expect(button('公開を再試行')).toBeEnabled();
  expect(attempts).toBe(1);
  await button('公開を再試行').click();
  await expect(button('公開結果を確認')).toBeEnabled();
  expect(retryId).toBe(lost);
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(k=>k.startsWith('ari-draft-publication:'))!;
    localStorage.setItem(key.slice(0,key.lastIndexOf(':'))+':broken','damaged');
  });
  await page.reload();
  await button('＋ 新しい原稿').click();
  await unlock();
  await expect(page.getByText(/公開済みであることを確認しました/)).toBeVisible();
  await expect(page.getByText(/公開記録を確認できません/)).toBeVisible();
  expect(publications).toBe(1);
  const chooser=page.waitForEvent('filechooser');
  await button('救出ファイルを開く').click();
  await (await chooser).setFiles(await file.path());
  await expect(body).toHaveValue('未保存テスト');
  await expect(button('救出ファイルを開く')).toBeDisabled();
  expect(publications).toBe(1);
});

test('投稿応答が失われても再読み込み後に同じIDで照合する', async ({page}) => {
  const ids: string[] = [];
  let row: Record<string,unknown> | undefined;
  await page.route('http://127.0.0.1:54329/**',async route => {
    const request = route.request();
    if (new URL(request.url()).pathname.endsWith('/novels')) {
      if (request.method() === 'POST') {
        const item = request.postDataJSON()[0];
        ids.push(item.id);
        row ??= item;
        return route.fulfill({status:409,json:{code:'23505',message:'internal-secret-test'}});
      }
      if (ids.length > 1) return route.fulfill({json:[row]});
    }
    return route.fulfill({json:[]});
  });
  page.on('dialog',d=>d.accept());
  await page.goto('/post');
  await page.locator('.form-table input[type=text]').first().fill('架空投稿');
  const body = page.locator('textarea[maxlength="100000"]');
  await body.fill('架空の本文');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  for(let i=0;i<2;i++){
    await expect(body).toHaveValue('架空の本文');
    await page.getByRole('tab',{name:'プレビュー'}).click();
    await page.getByRole('button',{name:'投稿する'}).click();
    if (!i) {
      await expect(page.getByText(/投稿完了を確認できません/)).toBeVisible();
      await expect(page.getByText(/internal-secret-test/)).toHaveCount(0);
      await page.reload();
      await expect(page.getByText(/前の投稿結果が未確認/)).toBeVisible();
      await page.getByRole('button',{name:'再送せず公開を確認'}).click();
      await expect(page.getByText(/投稿完了を確認できません/)).toBeVisible();
      expect(ids).toHaveLength(1);
    }
  }
  await expect(page).toHaveURL(/\/$/);
  expect(ids).toHaveLength(2);
  expect(ids[0]).toBe(ids[1]);
});

test('投稿の応答待ちに別タブが保存した新版は削除しない',async({page,context})=>{
  let release!:()=>void;
  const wait=new Promise<void>(resolve=>{ release=resolve; });
  let sent=false;
  await context.route('http://127.0.0.1:54329/**',async route=>{
    const req=route.request();
    if(req.method()==='POST' && new URL(req.url()).pathname.endsWith('/novels')){
      sent=true;
      await wait;
      return route.fulfill({status:201,json:[]});
    }
    return route.fulfill({json:[]});
  });
  const selector='textarea[maxlength="100000"]';
  await page.goto('/post');
  await page.locator('.form-table input[type=text]').first().fill('架空投稿');
  await page.locator(selector).fill('投稿対象');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  const other=await context.newPage();
  await other.goto('/post');
  await expect(other.locator(selector)).toHaveValue('投稿対象');
  page.on('dialog',d=>d.accept());
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await page.getByRole('button',{name:'投稿する'}).click();
  try {
    await expect.poll(()=>sent).toBe(true);
    await other.locator(selector).fill('送信後の変更');
    await expect(other.getByText(/この端末に保存済み/)).toBeVisible();
  } finally { release(); }
  await expect(page).toHaveURL(/\/$/);
  await other.reload();
  await expect(other.locator(selector)).toHaveValue('送信後の変更');
});

test('復帰時の古い応答と別タブでの非表示化を分離する', async ({page}) => {
  let calls = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const canary = 'SYNTHETIC-OLD-TITLE';
  const logs: string[] = [];
  page.on('console', event => logs.push(event.text()));
  await page.addInitScript(() => {
    localStorage.setItem('ari_novel_list_cache_v1','invalid');
    localStorage.setItem('other-draft','keep');
  });
  await page.route('http://127.0.0.1:54329/**', async route => {
    if (!route.request().url().includes('list_public_novels')) return route.fulfill({json:[]});
    const n = ++calls;
    if (n === 2) await gate;
    if (n >= 3) return route.fulfill({status:403,json:{message:canary}});
    return route.fulfill({json:[{id:'old',title:canary,author:'架空',date:'2026-01-01',total_count:1}]});
  });
  await page.goto('/');
  await expect(page.locator('#root').getByText(canary)).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await expect.poll(()=>calls).toBe(2);
  await page.evaluate(() => {
    const channel = new BroadcastChannel('ari-visibility-v1');
    channel.postMessage('refresh'); channel.close();
  });
  await expect(page.getByText(/一覧の取得に失敗/)).toBeVisible();
  release();
  await page.waitForLoadState('networkidle');
  expect(await page.content()).not.toContain(canary);
  expect(logs.join('')).not.toContain(canary);
  expect(page.url()).not.toContain(canary);
  expect(await page.evaluate(()=>[localStorage.getItem('ari_novel_list_cache_v1'),localStorage.getItem('other-draft')])).toEqual([null,'keep']);
  expect(calls).toBe(3);
});


test('明確な拒否では再照合せず原稿を保持する',async({page})=>{
  let probes = 0;
  page.on('dialog', dialog => dialog.accept());
  await page.route('http://127.0.0.1:54329/**', async route=>{
    const req = route.request();
    if (new URL(req.url()).pathname.endsWith('/novels')) {
      if (req.method() === 'POST') return route.fulfill({status:403,json:{code:'42501',message:'secret-rejection'}});
      probes++;
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/post');
  await page.locator('.form-table input[type=text]').first().fill('架空投稿');
  const body = page.locator('textarea[maxlength="100000"]');
  await body.fill('拒否時にも残す原稿');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await page.getByRole('button',{name:'投稿する'}).click();
  await expect(page.getByText(/今回の投稿は拒否/)).toBeVisible();
  expect(await page.content()).not.toContain('secret-rejection');
  await expect(page.getByText(/前の投稿結果が未確認/)).toHaveCount(0);
  expect(probes).toBe(0);
  await page.reload();
  await expect(body).toHaveValue('拒否時にも残す原稿');
  await expect(page.getByText(/前の投稿結果が未確認/)).toHaveCount(0);
});

test('通信失敗時は作品を隠し、再取得後に未送信の感想を戻す',async({page})=>{
  let down = false;
  await page.route('http://127.0.0.1:54329/**',async route=>{
    if(new URL(route.request().url()).pathname.endsWith('/novels')) {
      return route.fulfill(down ? {status:403,json:{message:'canary-failure'}} :
        {json:{id:'retain',title:'一時作品',author:'架空',body:'校正用テスト本文',is_hidden:false,date:'2026-01-01'}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/read/retain');
  const area = page.locator('.comment-form textarea');
  await area.fill('未送信の感想');
  down = true;
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')));
  const retry = page.getByRole('button',{name:'再読み込み'});
  await expect(retry).toBeVisible();
  expect(await page.content()).not.toMatch(/一時作品|校正用テスト本文|canary-failure/);
  down = false;
  await retry.click();
  await expect(area).toHaveValue('未送信の感想');
});

test('ブラウザで戻るときに保存を確認し、キャンセル後も再試行できる',async({page})=>{
  await page.route('http://127.0.0.1:54329/**',route=>route.fulfill({json:[]}));
  await page.goto('/');
  const post = page.locator('#root').getByRole('link',{name:/新規投稿/}).first();
  await post.click();
  const area = page.locator('textarea[maxlength="100000"]');
  await area.fill('保存した架空の原稿');
  await expect(page.getByText(/この端末に保存済み/)).toBeVisible();
  await page.goBack();
  await expect(post).toBeVisible();
  await post.click();
  await expect(area).toHaveValue('保存した架空の原稿');
  await page.getByLabel('この端末に保存しない').check();
  await area.fill('保存しない架空の原稿');
  const prompt = page.waitForEvent('dialog');
  await page.evaluate(()=>history.back());
  await (await prompt).dismiss();
  await expect(area).toHaveValue('保存しない架空の原稿');
  await expect(page).toHaveURL(/post$/);
  page.once('dialog',dialog=>dialog.accept());
  await page.goBack();
  await expect(post).toBeVisible();
});

for (const width of [390,1366]) test('ゴミ箱から非表示に復元 '+width,async({page})=>{
  await page.setViewportSize({width,height:850});
  let checks=0;
  let receipt:any;
  const operations:string[]=[];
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
    } else if (url.pathname.endsWith('/rpc/admin_article_page')) {
      const detail=route.request().postDataJSON().requested;
      return route.fulfill({json:{total:1,items:[{revision:operations.length+1,comment_count:3,id:'n1',title:'対象作品',author:'作者',
        body:detail?'保全した原稿':null,date:'2026-01-01T00:00:00Z',view_count:0,is_hidden:!!operations.length,
        trashed_at:operations.length===1?'2026-02-01T00:00:00Z':null,is_ryuseigai:false}]}});
    } else if (url.pathname.endsWith('/rpc/admin_novel_mutate') && method==='POST') {
      const {expected,operation}=route.request().postDataJSON();
      expect(expected).toEqual([{id:'n1',revision:operations.length+1,comments:3,archive:false,hidden:!!operations.length}]);
      operations.push(operation);
      receipt={operation_id:route.request().postDataJSON().patch.op,novel_id:'n1',action:operation,previous_revision:operations.length,previous_hidden:false,previous_archive:false,after_hidden:true,after_archive:false,after_trash:operation==='trash',after_revision:operations.length+1,batch_size:1,created_at:new Date().toISOString()};
      return operation==='trash' && width===390 ? route.abort() : route.fulfill({json:true});
    } else if (url.pathname.endsWith('/rpc/admin_receipt_page')) {
      return route.fulfill({json:checks++ ? [receipt] : []});
    } else return route.fulfill({json:[]});
  });
  page.on('dialog',d=>d.accept());
  await page.goto('/admin');
  await page.locator('input[type=email]').fill('admin@example.test');
  await page.locator('input[type=password]').fill('test-password');
  const button=(name:string|RegExp)=>page.getByRole('button',{name,exact:true});
  await button('ログイン').click();
  await button('対象作品 の操作').click();
  let mutations=0;
  await page.route('**/rpc/read_editions',route=>{
    const {wanted,managing}=route.request().postDataJSON();
    expect(managing).toBe(true);
    return route.fulfill({json:{revision:1,current:2,versions:[2,1].map(num=>({num,stamp:String(num),published:'2026-01-01',doc:wanted.includes(num)?{body:'原稿'+num,title:'対象作品'}:null}))}});
  });
  await page.route('**/rpc/manage_edition',route=>{mutations++;return route.abort()});
  await button('版の管理').click();
  const panel=page.getByRole('dialog',{name:'版の管理'});
  await panel.getByText('例外的な管理操作').last().click();
  const remove=button('この版を完全削除');
  await remove.click();
  await expect(panel.getByRole('button',{name:'キャンセル'})).toBeFocused();
  await button('第1版を完全削除').press('Enter');
  await page.keyboard.press('Escape');
  await expect(remove).toBeFocused();
  await button('変更箇所を見る').click();
  await expect(panel.locator('ins')).toContainText('2');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(button('対象作品 の操作')).toBeFocused();
  expect(mutations).toBe(0);
  await button('対象作品 の操作').click();
  await button('ゴミ箱へ移動').click();
  if (width===390) {
    await button('再送せず操作結果を確認').click();
    await expect(page.getByText(/記録はまだありません/)).toBeVisible();
    await button('再送せず操作結果を確認').click();
    await expect(page.getByText(/反映済みです/)).toBeVisible();
    await expect(page.locator('.receipt-list')).toContainText('ゴミ箱（第2版）');
  }
  await button(/^ゴミ箱 .*1/).click();
  await button('内容を確認').click();
  await expect(page.getByText('保全した原稿')).toBeVisible();
  await button('復元').click();
  await button(/^非表示 .*1/).click();
  await expect(page.locator('.admin-table tbody')).toContainText('対象作品');
  expect(operations).toEqual(['trash','restore']);
});

test('一覧の定期確認とページ離脱後の遅延応答で旧記事を表示しない',async({page})=>{
  await page.clock.install();
  let calls=0, release!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve});
  await page.route('http://127.0.0.1:54329/**',async route=>{
    if(!route.request().url().includes('list_public_novels')) return route.fulfill({json:[]});
    const n=++calls;
    if(n===2) await pending;
    return route.fulfill({json:n<=2?[{id:'old',title:'古い合成作品',author:'架空',date:'2026-01-01',total_count:1}]:[]});
  });
  await page.goto('/');
  await expect(page.locator('#root').getByText('古い合成作品')).toBeVisible();
  await page.evaluate(()=>{
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(()=>calls).toBe(2);
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true})));
  expect(await page.content()).not.toContain('古い合成作品');
  await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
  await expect.poll(()=>calls).toBe(3);
  release();
  await page.waitForLoadState('networkidle');
  expect(await page.content()).not.toContain('古い合成作品');
  expect(calls).toBe(3);
  await page.clock.fastForward(30_000);
  await expect.poll(()=>calls).toBe(4);
});

import './draft-cost';
import './draft-layout';

for(const width of [390,1366])test('版の履歴・比較・制限 '+width,async({page})=>{
 await page.setViewportSize({width,height:844});
 const {story}=JSON.parse((await import('node:fs')).readFileSync('e2e/fixtures/fragment-samples.json','utf8'));
 let hidden=false;
 await page.route('**/rpc/read_editions',route=>{
   const {work,wanted,managing}=route.request().postDataJSON();
   expect(managing).toBe(false);expect(work).toBe('100');
   return route.fulfill({json:hidden?null:{current:2,versions:[2,1].map(num=>({num,kind:num===1?'start':'edit',published:'2026-01-01',
    doc:wanted.includes(num)?{title:'十二人目のあとで',body:story+(num===2?'\n追記':'')}:null}))}});
 });
 await page.goto('/read/100/history');
 await page.getByText('第1版と比較').click();
 await expect(page.locator('ins')).toContainText('追記');
 await page.getByText('変更前を読む').click();
 await expect(page.locator('.article-title')).toHaveText('十二人目のあとで');
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const anchor=page.locator('.article-table .margin-anchor').first();
 await expect(anchor).toHaveCSS('margin-top','0px');
 await expect(anchor).toHaveCSS('min-height','24px');
 hidden=true;
 await page.evaluate(()=>{const c=new BroadcastChannel('ari-visibility-v1');c.postMessage('refresh');c.close()});
 await expect(page.getByRole('alert')).toBeVisible();
 await expect(page.locator('.article-title')).toHaveCount(0);
});

for(const width of [320,375,1366])test('日本語の版比較と制限後の再確認 '+width,async({page})=>{
 await page.setViewportSize({width,height:800});
 await page.emulateMedia({colorScheme:width===375?'light':'dark',reducedMotion:'reduce'});
 let restricted=false;
 await page.route('**/rpc/read_editions',route=>{
   const {wanted,archive,managing}=route.request().postDataJSON();
   expect(archive).toBe(true);expect(managing).toBe(false);
   const versions=(restricted?[4,3]:[4,3,1]).map(num=>({num,kind:'edit',published:'2026-12-01',
     doc:wanted.includes(num)?{title:'原稿',body:'この制度には、'+(num===1?'十分な葛󠄀':'一定の葛󠄁')+'がある。<em>記法</em>'}:null}));
   return route.fulfill({json:{current:4,versions}});
 });
 await page.goto('/ryuseigai/read/100/history');
 await page.getByLabel('比較元').selectOption('1');
 await page.getByText('古い順に比較').press('Enter');
 await expect(page).toHaveURL(/diff\/1\/4$/);
 await expect(page.locator('del')).toContainText('十分な葛󠄀');
 await expect(page.locator('ins')).toContainText('一定の葛󠄁');
 await expect(page.locator('.revision-diff em')).toHaveCount(0);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 restricted=true;
 await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
 await expect(page.getByRole('alert')).toBeVisible();
 await expect(page.locator('.revision-diff')).toHaveCount(0);
 await page.goBack();
 await expect(page.getByText('第1版を読む')).toHaveCount(0);
});

test('版の履歴の再確認がタイムアウトしたら旧本文を隠す',async({page})=>{
 await page.clock.install();
 let hold=false,release!:()=>void;
 const slow=new Promise<void>(r=>release=r);
 await page.route('**/rpc/read_editions',async route=>{
   if(hold)await slow;
   await route.fulfill({json:{current:1,versions:[{num:1,kind:'first',published:'2026-01-01',doc:{title:'旧本文',body:'試験用'}}]}}).catch(()=>{});
 });
 try{
   await page.goto('/read/100/v/1');
   await expect(page.locator('.article-title')).toBeVisible();
   hold=true;
   const checking=page.waitForRequest('**/rpc/read_editions');
   await page.clock.fastForward(30000);await checking;
   await page.clock.fastForward(16000);
   await expect(page.getByRole('alert')).toBeVisible();
   await expect(page.locator('.article-title')).toHaveCount(0);
 }finally{release()}
});

for (const width of [375,1366]) test('作者のXプロフィールと予約名 '+width,async({page,context})=>{
  await page.setViewportSize({width,height:width===375?667:800});
  await page.emulateMedia({colorScheme:width===375?'dark':'light'});
  await context.route('https://x.com/**',route=>route.fulfill({contentType:'text/html',body:'local fixture'}));
  await context.route('http://127.0.0.1:54329/**',route=>{
    const url=new URL(route.request().url());
    const novel={id:'profile',title:'見本',author:'筆名',body:'架空の本文',date:'2026-01-01',view_count:0,is_hidden:false,is_ryuseigai:false,x_handle:'@abc'};
    return route.fulfill({json:url.pathname.endsWith('/novels') && url.searchParams.has('id') ? novel : []});
  });
  await page.goto('/read/profile');
  const link=page.getByRole('link',{name:'@abc のXプロフィール（新しいタブで開く）'});
  await expect(link).toBeVisible();
  await expect(link.locator('..')).toHaveText('筆名（@abc）');
  await expect(link).toHaveAttribute('rel','noopener noreferrer');
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  const popup=context.waitForEvent('page');
  await link.focus();
  await link.press('Enter');
  const tab=await popup;
  await expect(tab).toHaveURL('https://x.com/abc');
  expect(await tab.evaluate(()=>window.opener===null)).toBe(true);
  await tab.close();
  await link.locator('..').evaluate(el=>(el as HTMLElement).style.writingMode='vertical-rl');
  await expect(link).toBeVisible();
  await page.goto('/post');
  await page.getByLabel('名前',{exact:true}).fill('管　理人');
  await expect(page.getByText('「管理人」は管理者専用の名前です。')).toBeVisible();
  await expect(page.getByLabel('Xアカウント名')).toHaveCount(0);
  await page.getByLabel('タイトル',{exact:true}).fill('見本');
  await page.getByLabel('本文',{exact:true}).fill('架空の本文');
  await page.getByRole('tab',{name:'プレビュー'}).click();
  await page.getByRole('button',{name:'投稿する',exact:true}).click();
  await expect(page.getByLabel('名前',{exact:true})).toHaveAttribute('aria-invalid','true');
  await expect(page.getByLabel('本文',{exact:true})).toHaveValue('架空の本文');
});
