import { defineConfig } from 'vite';

/**
 * The chat panel, `chat.js`. docs/08 § Embed: under 80 KB gzipped, loaded on first open or
 * after a 5 s idle prefetch — never on the customer's critical path.
 *
 * `emptyOutDir` is false so this second pass does not delete the loader the first pass just
 * wrote into the same directory.
 */
export default defineConfig({
  build: {
    lib: {
      entry: 'src/chat/index.ts',
      name: 'cnChat',
      formats: ['iife'],
      fileName: () => 'chat.js',
    },
    outDir: 'dist/widget/v1',
    emptyOutDir: false,
    minify: 'esbuild',
    sourcemap: true,
  },
});
