import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const out = fileURLToPath(new URL('./public', import.meta.url));

// The page builds into public/, next to the sign-in pages and icons that are served as they are.
export default defineConfig({
  root: 'web',
  publicDir: false,
  plugins: [react(), { name: 'clear-old-assets', buildStart() { rmSync(`${out}/assets`, { recursive: true, force: true }); } }],
  build: {
    outDir: out,
    emptyOutDir: false,
    // The page's CSP allows scripts from this site only, so nothing may be inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 1500,
  },
});
