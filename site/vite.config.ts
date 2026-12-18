import { defineConfig, type Plugin, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { docsPlugin, writePages } from './docgen/build.ts';

const root = decodeURIComponent(new URL('.', import.meta.url).pathname);
const GA_MEASUREMENT_ID = 'G-CGF35P1FG0';

const analyticsPlugin = (): Plugin => ({
  name: 'mergelight-analytics',
  apply: 'build',
  transformIndexHtml() {
    return [
      {
        tag: 'script',
        attrs: { async: true, src: `https://www.googletagmanager.com/gtag/js?id=${GA_MEASUREMENT_ID}` },
        injectTo: 'head',
      },
      {
        tag: 'script',
        children: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${GA_MEASUREMENT_ID}');`,
        injectTo: 'head',
      },
    ];
  },
});

export default defineConfig(async ({ isSsrBuild, command }): Promise<UserConfig> => {
  // The build-time render of the public pages (src/entry-server.tsx, used by prerender.ts) needs only the app's code:
  // no public files, docs pages or analytics.
  if (isSsrBuild) return { plugins: [react(), tailwindcss()], resolve: { alias: { '@': `${root}src` } }, publicDir: false };
  // The docs pages (from docs/, one level up) and the blog and comparison pages (from content/) are made before Vite builds them.
  // In `npm run dev` a draft that breaks the content rules is reported and left out, so the server still starts.
  const pages = await writePages(root, command === 'serve' ? { onContentError: (e) => console.error(`\n${e.message}\n`) } : {});
  return {
    plugins: [react(), tailwindcss(), docsPlugin(root), analyticsPlugin()],
    resolve: { alias: { '@': `${root}src` } },
    // The setup page uses the real workflow files from examples/, and the docs pages the files in docs/, one level up.
    server: { fs: { allow: ['..'] } },
    build: {
      rollupOptions: {
        input: { main: 'index.html', setup: 'setup/index.html', dashboard: 'dashboard/index.html', privacy: 'privacy/index.html', terms: 'terms/index.html', refunds: 'refunds/index.html', ...pages },
      },
    },
  };
});
