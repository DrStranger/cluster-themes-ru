// The owner's web page: built into dist/ and served by server/receiver.js (lib/ui_web.js) under /ui/. Two entries:
// index.html (the page, React) and login.html, the login page in the site's look: a second entry with no script (its
// CSP has no script-src), a real form, so password managers offer to save it and fill it later. The receiver fills its
// placeholders with escaped values (server/lib/login.js fillTemplate). login.html holds no HTML comment: any visitor
// gets that page, so its notes live here (lib/ui_web.js also drops comments from the built file).
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: '/ui/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // no file inlined as data: (the page's CSP takes fonts and scripts from this site only)
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    chunkSizeWarningLimit: 900,
    assetsInlineLimit: 0,
    rolldownOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        login: fileURLToPath(new URL('./login.html', import.meta.url)),
      },
    },
  },
  server: {
    port: 5173,
    // npm run dev: the data, the login and the page's POSTs from a local receiver (server/web/dev/seed.cjs on 8091)
    proxy: {
      '/ui/api': { target: 'http://127.0.0.1:8091', changeOrigin: false },
      '/login': { target: 'http://127.0.0.1:8091', changeOrigin: false },
      '/logout': { target: 'http://127.0.0.1:8091', changeOrigin: false },
    },
  },
});
