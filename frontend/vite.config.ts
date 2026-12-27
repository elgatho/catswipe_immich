import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    svelte(),
    tailwindcss(),
    // Konfigurację SW i manifestu prowadzi T2b (src/sw.ts, public/manifest.webmanifest).
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      manifest: false,
      injectRegister: false,
      injectManifest: { globPatterns: ['**/*.{js,css,html,svg,png,webmanifest,woff2}'] },
    }),
  ],
  // changeOrigin: false – backend porównuje Origin z Host, więc Host nie może być podmieniony
  server: { proxy: { '/api': { target: 'http://127.0.0.1:8443', changeOrigin: false } } },
  build: { target: 'es2022' },
});
