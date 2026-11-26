import { catalog } from './vendor/turbomedia-player.esm.js';

/**
 * Exemple de référence pour la section « contrôle programmatique » du guide d'intégration
 * (GUIDE.md) : tout le pattern catalogue (liste de projets, onglets de séquence, chargement à la
 * demande) est désormais factorisé dans le player lui-même (`TurboMedia.catalog`), donc cette page
 * n'a plus besoin de le réimplémenter — elle se contente de le monter et d'écouter ses événements.
 */
const instance = await catalog('#catalog-host', 'catalog.json', {
  mode: 'step',
  controls: true,
  startOverlay: true,
});

instance.on('error', (error) => console.error('TurboMedia.catalog :', error));
instance.on('projectchange', ({ project }) => {
  document.title = `TurboMédia — ${project.title}`;
});
