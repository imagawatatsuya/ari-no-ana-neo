import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fastHomePreview } from './scripts/fast-home-preview.mjs';
import { contentSecurityPolicy } from './scripts/security-policy.mjs';

export default defineConfig(({ mode, command, isPreview }) => {
  const isRyuseigaiDev = mode === 'ryuseigai-dev';
  if (isRyuseigaiDev && (command !== 'serve' || isPreview)) {
    throw new Error('Use npm run dev:ryuseigai to start the local development server.');
  }
  const env = isRyuseigaiDev ? {} : loadEnv(mode, process.cwd(), 'VITE_');
  const home = isPreview || isRyuseigaiDev ? null : fastHomePreview(env, mode);
  const csp = contentSecurityPolicy(env.VITE_SUPABASE_URL || '', command === 'serve', mode === 'e2e');
  const previewCsp = home && command === 'build' ? csp.replace("script-src 'self'", "script-src 'self' " + home.hash) : csp;
  return {
    ...(isRyuseigaiDev && {
      envDir: false as const,
      envPrefix: [],
      define: { 'import.meta.env.VITE_ADMIN_PASSWORD': JSON.stringify('ryuseigai-local-only') },
      server: { host: '127.0.0.1', port: 5190, strictPort: true },
    }),
    plugins: [react(), {
      name: 'security-policy',
      transformIndexHtml: { order: 'pre', handler: () => [{
        tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: previewCsp }, injectTo: 'head-prepend',
      }] },
    }, ...(home ? [{
      name: 'fast-home-preview',
      transformIndexHtml(html: string) { return { html: home.render(html), tags: home.tags }; },
    }] : [])],
    build: { target: ['es2020', 'edge88', 'firefox78', 'chrome87', 'safari14'], assetsInlineLimit: 0 },
    base: '/',
  };
});
