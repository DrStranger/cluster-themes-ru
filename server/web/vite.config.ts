// The owner's web page: built into dist/ and served by server/receiver.js (lib/ui_web.js) under /ui/.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  base: '/ui/',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // no file inlined as data: (the page's CSP takes fonts and scripts from this site only)
  build: { outDir: 'dist', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 900, assetsInlineLimit: 0 },
  server: {
    port: 5173,
    // npm run dev: the data from a local receiver (server/web/dev/seed.cjs on 8091)
    proxy: { '/ui/api': { target: 'http://127.0.0.1:8091', changeOrigin: false } },
  },
});
