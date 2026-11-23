import { defineConfig } from 'vite';

/**
 * Deux sorties :
 *  - turbomedia-player.js  : IIFE autonome (global `TurboMedia` + auto-initialisation), à embarquer via <script>
 *  - turbomedia-player.mjs : module ES pour les bundlers
 */
export default defineConfig({
  build: {
    target: 'es2019',
    emptyOutDir: true,
    sourcemap: false,
    lib: {
      entry: 'src/browser.ts',
      name: 'TurboMedia',
      formats: ['iife', 'es'],
      fileName: (format) => (format === 'iife' ? 'turbomedia-player.js' : 'turbomedia-player.mjs'),
    },
  },
});
