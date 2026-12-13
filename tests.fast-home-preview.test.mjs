import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fastHomePreview, normalizeInlineScript } from './scripts/fast-home-preview.mjs';

const enabled = {
  VITE_FAST_HOME: '1',
  VITE_SUPABASE_URL: 'https://test-project.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'sb_publishable_test-only',
};

test('enable valid production builds, retain an explicit rollback and skip builds without config', () => {
  assert.notEqual(fastHomePreview({ ...enabled, VITE_FAST_HOME: '' }, 'production'), null);
  assert.equal(fastHomePreview({}, 'production'), null);
  assert.equal(fastHomePreview({ ...enabled, VITE_FAST_HOME: '0' }, 'production'), null);
  assert.equal(fastHomePreview({ ...enabled, VITE_FAST_HOME: '' }, 'e2e'), null);
});

test('rendered script has an exact hash and static HTML contains no titles', () => {
  const route = fastHomePreview(enabled, 'production');
  const [script] = route.tags;
  const hash = createHash('sha256').update(script.children).digest('base64');
  assert.equal(route.hash, "'sha256-" + hash + "'");
  assert.match(script.children, /\/rest\/v1\/rpc\/list_public_novels/);
  const html = route.render('<div id="root"></div>');
  assert.match(html, /<ul id="fast-home-list"><\/ul>/);
  assert.match(html, /<div id="root"><\/div>/);
});

test('rejects off-origin endpoints and service credentials', () => {
  for (const VITE_SUPABASE_URL of ['https://test.invalid', 'https://user@test.supabase.co', 'https://test.supabase.co/path', 'http://127.0.0.1:54329']) {
    assert.throws(() => fastHomePreview({ ...enabled, VITE_SUPABASE_URL }, 'production'));
  }
  assert.throws(() => fastHomePreview({ ...enabled, VITE_SUPABASE_ANON_KEY: 'sb_secret_test' }, 'production'));
  const serviceRole = 'eyJ.test-'.replace('test-', Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')) + '.signature';
  assert.throws(() => fastHomePreview({ ...enabled, VITE_SUPABASE_ANON_KEY: serviceRole }, 'production'));
});

test('normalizes a Windows checkout before calculating the browser CSP hash', () => {
  const lf = 'a();\nb();\nc();';
  assert.equal(normalizeInlineScript('a();\r\nb();\rc();\r\n'), lf);
  assert.equal(normalizeInlineScript(lf), lf);
});
