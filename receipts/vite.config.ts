// The Receipts client, built into dist-receipts/ and served under /receipts/.
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/receipts/',
  publicDir: false,
  plugins: [preact()],
  build: { outDir: '../dist-receipts', emptyOutDir: true },
});
