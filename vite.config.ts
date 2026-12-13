import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fastHomePreview } from './scripts/fast-home-preview.mjs';
import { contentSecurityPolicy } from './scripts/security-policy.mjs';

// https://vitejs.dev/config/
export default defineConfig(({ mode, command, isPreview }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const home = isPreview ? null : fastHomePreview(env, mode);
  const csp = contentSecurityPolicy(env.VITE_SUPABASE_URL || '', command === 'serve', mode === 'e2e');
  const previewCsp = home && command === 'build' ? csp.replace("script-src 'self'", "script-src 'self' " + home.hash) : csp;
  return {
    plugins: [react(), {
      name: 'security-policy',
      transformIndexHtml: { order: 'pre', handler: () => [{
        tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: previewCsp }, injectTo: 'head-prepend',
      }] },
    }, ...(home ? [{
      name: 'fast-home-preview',
      transformIndexHtml(html: string) { return { html: home.render(html), tags: home.tags }; },
    }] : [])],
    // Keep fonts as same-origin files so CSP does not need data: fonts.
    build: { target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'], assetsInlineLimit: 0 },
    base: '/',
  };
});
