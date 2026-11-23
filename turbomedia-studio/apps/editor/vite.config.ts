import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * En développement, `/api` est relayé vers le serveur local (npm run serve) s'il tourne :
 * l'éditeur détecte alors automatiquement le mode serveur.
 * `base: './'` permet de servir le build depuis n'importe quel sous-dossier (mode 100 % navigateur).
 */
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:4317' },
  },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 800,
  },
});
