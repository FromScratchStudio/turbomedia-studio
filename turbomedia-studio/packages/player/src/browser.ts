/**
 * Point d'entrée du script embarquable : expose `window.TurboMedia`
 * et initialise automatiquement les conteneurs `data-turbomedia`.
 */
import { autoInit } from './embed';

export * from './index';

if (typeof document !== 'undefined') {
  const run = () => void autoInit().catch((error: unknown) => console.error(error));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
}
