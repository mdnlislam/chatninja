import { defineConfig } from 'vite';

/**
 * The loader, `cn.js`. docs/08 § Embed: it must stay under 8 KB, because it is the only
 * blocking-ish asset on the customer's page — everything else is lazy.
 *
 * It therefore contains no Preact and no chat UI: just the `$cn` queue, the launcher, and
 * the code that fetches `chat.js`. The CI budget check in .github/workflows/ci.yml measures
 * exactly this file.
 */
export default defineConfig({
  build: {
    lib: { entry: 'src/index.ts', name: 'cn', formats: ['iife'], fileName: () => 'cn.js' },
    outDir: 'dist/widget/v1',
    emptyOutDir: true,
    minify: 'esbuild',
    sourcemap: true,
  },
});
