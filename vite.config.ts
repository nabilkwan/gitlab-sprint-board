import { readdirSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const out = fileURLToPath(new URL('./public', import.meta.url));

// The page builds into public/, next to the sign-in pages and icons that are served as they are.
export default defineConfig({
  root: 'web',
  publicDir: false,
  plugins: [react(), {
    // Old builds' files go once the new ones are written. The folder itself stays, so a running
    // wrangler dev keeps watching it and an open page keeps its files during a rebuild.
    name: 'clear-old-assets',
    writeBundle(_options, bundle) {
      const keep = new Set(Object.keys(bundle).map((f) => f.replace(/^assets\//, '')));
      for (const f of readdirSync(`${out}/assets`)) if (!keep.has(f)) rmSync(`${out}/assets/${f}`, { recursive: true, force: true });
    },
  }],
  build: {
    outDir: out,
    emptyOutDir: false,
    // The page's CSP allows scripts from this site only, so nothing may be inlined.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    chunkSizeWarningLimit: 1500,
  },
});
