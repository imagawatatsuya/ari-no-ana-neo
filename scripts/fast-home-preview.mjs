import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

// HTML parsing normalizes CRLF and CR before checking an inline script's CSP hash.
export const normalizeInlineScript = (source) => source.replace(/\r\n?/g, '\n').trim();
const bootstrap = normalizeInlineScript(readFileSync(new URL('./fast-home-bootstrap.js', import.meta.url), 'utf8'));
const shell = '<section id="fast-home" aria-label="公開ホーム"><header><h1>文章アリの穴NEO</h1><p>匿名で文章を投稿・添削できる場所</p><nav aria-label="メニュー"><a href="/">作品一覧</a>　<a href="/post">投稿する</a></nav></header><h2>作品一覧</h2><p id="fast-home-status" role="status">作品一覧を読み込んでいます……</p><ul id="fast-home-list"></ul></section>';
const css = '#fast-home{display:none}html[data-fast-home] #root{display:none}html[data-fast-home] #fast-home{display:block;box-sizing:border-box;max-width:64rem;margin:auto;padding:1rem;font-family:system-ui,sans-serif}#fast-home h1,#fast-home h2{margin:.55em 0}#fast-home-list{padding-inline-start:1.4rem}#fast-home-list a{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:.3rem 0}';

export function fastHomePreview(env, mode) {
  const setting = env.VITE_FAST_HOME;
  const explicit = setting === '1';
  if (setting === '0' || (!explicit && mode !== 'production')) return null;
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) return null;
  let url;
  try { url = new URL(env.VITE_SUPABASE_URL); }
  catch (error) { if (explicit) throw error; return null; }
  const localFixture = mode === 'e2e' && url.protocol === 'http:' && url.hostname === '127.0.0.1';
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (!localFixture && (url.protocol !== 'https:' || url.port || !/^[a-z0-9-]+\.supabase\.co$/.test(url.hostname)))) {
    if (explicit) throw new Error('Fast home requires a standard Supabase origin');
    return null;
  }
  const key = env.VITE_SUPABASE_ANON_KEY ?? '';
  let legacy = false;
  if (!localFixture && !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) {
    const parts = key.split('.');
    try { legacy = parts.length === 3 && JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')).role === 'anon'; } catch {}
    if (!legacy || !/^[a-zA-Z0-9_.-]+$/.test(key)) {
      if (explicit) throw new Error('Fast home accepts only the public anonymous key');
      return null;
    }
  }
  const config = JSON.stringify({ key, legacy, endpoint: new URL('/rest/v1/rpc/list_public_novels', url).href }).replace(/</g, '\\u003c');
  const code = bootstrap.replace('__FAST_HOME_CONFIG__', () => config);
  return {
    hash: "'sha256-" + createHash('sha256').update(code).digest('base64') + "'",
    render: (html) => html.replace('<div id="root"></div>', () => shell + '<div id="root"></div>'),
    tags: [
      { tag: 'script', children: code, injectTo: 'head' },
      { tag: 'style', children: css, injectTo: 'head' },
    ],
  };
}
