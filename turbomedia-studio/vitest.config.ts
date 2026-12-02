import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.{ts,tsx,js}'],
    // Doubles AppleDouble (`._fichier`) créés par macOS sur les volumes non HFS : pas des tests, illisibles par le transformeur.
    exclude: ['**/node_modules/**', '**/dist/**', '**/._*'],
    environmentMatchGlobs: [['packages/player/**', 'jsdom']],
  },
});
