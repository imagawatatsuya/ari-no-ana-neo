import { test, expect } from 'playwright/test';
import { createServer } from 'vite';
import { createServer as createSocketServer } from 'node:net';

test('development mode leaves normal storage untouched on the same origin', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === 'online');
  const socket = createSocketServer();
  await new Promise<void>(resolve => socket.listen(0, '127.0.0.1', resolve));
  const address = socket.address();
  if (!address || typeof address === 'string') throw new Error('No local port');
  const port = address.port;
  await new Promise<void>((resolve, reject) => socket.close(error => error ? reject(error) : resolve()));
  const server = await createServer({
    mode: 'ryuseigai-dev',
    server: { host: '127.0.0.1', port, strictPort: true },
  });
  await server.listen();
  try {
    await page.goto(`http://127.0.0.1:${port}/`);
    await expect(page.getByText('モード: オフライン')).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem('bunsho_novels_v2', 'normal-data');
      localStorage.setItem('ari_post_draft_v1', 'normal-draft');
      sessionStorage.setItem('bunsho_admin_auth_v1', 'normal-auth');
    });
    await page.reload();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('ryuseigai-dev:bunsho_novels_v2'))).not.toBeNull();
    expect(await page.evaluate(() => [
      localStorage.getItem('bunsho_novels_v2'),
      localStorage.getItem('ari_post_draft_v1'),
      sessionStorage.getItem('bunsho_admin_auth_v1'),
      localStorage.getItem('ryuseigai-dev:bunsho_novels_v2'),
    ])).toEqual(['normal-data', 'normal-draft', 'normal-auth', expect.any(String)]);
  } finally {
    await server.close();
  }
});
