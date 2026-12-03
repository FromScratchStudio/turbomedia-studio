import type { EditorSession } from '../state/context';

const FRAME = 40;

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName);
}

/** Raccourcis clavier globaux de l'éditeur. Renvoie la fonction de désinscription. */
export function bindShortcuts(session: EditorSession, handlers: { preview: () => void }): () => void {
  const { store, clock, actions } = session;

  const onKeyDown = (e: KeyboardEvent) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Raccourcis actifs même pendant une saisie
    if (mod && key === 's') {
      e.preventDefault();
      void session.saveNow();
      return;
    }
    if (isTyping(e.target) || document.querySelector('.dialog-backdrop')) return;

    let handled = true;
    if (mod && key === 'z' && !e.shiftKey) store.undo();
    else if (mod && ((key === 'z' && e.shiftKey) || key === 'y')) store.redo();
    else if (mod && key === 'd') actions.duplicateSelectedLayer();
    else if (mod && !e.shiftKey && key === 'g') actions.groupSelectedLayers();
    else if (mod && e.shiftKey && key === 'g') actions.ungroupSelectedGroup();
    else if (mod && e.altKey && key === 'c') actions.copySelectedLayerStyle();
    else if (mod && e.altKey && key === 'v') actions.pasteStyleToSelectedLayer();
    else if (mod && key === 'enter') handlers.preview();
    else if (mod) handled = false;
    else if (e.key === ' ') clock.toggle();
    else if (e.key === 'Delete' || e.key === 'Backspace') actions.deleteSelection();
    else if (e.key === 'Escape') store.selectLayer(null);
    else if (key === 'm') actions.addMarkerAtPlayhead();
    else if (key === 'k') actions.splitShotAtPlayhead();
    else if (key === 't') actions.addTextLayer();
    else if (key === 'r') actions.addRoughLayer();
    else if (key === 'p') actions.addPanelLayer();
    else if (key === 'g') actions.addAdjustLayer();
    else if (e.key === 'Home') clock.seek(0);
    else if (e.key === 'End') clock.seek(Number.MAX_SAFE_INTEGER);
    else if (e.key === ',') clock.seek(clock.time - FRAME);
    else if (e.key === '.') clock.seek(clock.time + FRAME);
    else if (e.key.startsWith('Arrow')) {
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      actions.nudgeSelectedLayer(dx, dy);
    } else handled = false;

    if (handled) e.preventDefault();
  };

  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

export const SHORTCUTS: [string, string][] = [
  ['Espace', 'Lecture / pause'],
  ['Ctrl+Z / Ctrl+Maj+Z', 'Annuler / rétablir'],
  ['Double tape à 3 doigts / tape à 3 doigts', 'Annuler / rétablir (écran tactile)'],
  ['Pincer / glisser à 2 doigts', 'Zoomer / se déplacer sur la scène et la timeline (écran tactile)'],
  ['Ctrl+S', 'Enregistrer'],
  ['Ctrl+D', 'Dupliquer le calque'],
  ['Ctrl+G', 'Grouper les calques sélectionnés (Ctrl/Maj+clic dans la timeline)'],
  ['Ctrl+Maj+G', 'Dissocier le groupe sélectionné'],
  ['Ctrl+Alt+C', 'Copier la mise en page du calque sélectionné'],
  ['Ctrl+Alt+V', 'Coller la mise en page copiée sur le calque sélectionné'],
  ['Ctrl+Entrée', 'Aperçu'],
  ['Suppr', 'Supprimer la sélection'],
  ['Flèches (+Maj)', 'Déplacer le calque de 1 px (10 px)'],
  ['M', 'Point d’arrêt à la tête de lecture'],
  ['K', 'Couper le découpage (nouveau plan) à la tête de lecture'],
  ['T', 'Nouveau calque texte'],
  ['R', 'Nouveau calque croquis'],
  ['P', 'Nouveau panneau (surface de couleur)'],
  ['G', 'Nouveau calque de réglages'],
  [', / .', 'Image précédente / suivante'],
  ['Début / Fin', 'Aller au début / à la fin'],
  ['Outil 🕸 Déformer : Maj+clic', 'Ajouter/retirer un sommet de la sélection (glisser dans le vide : sélection par rectangle)'],
  ['Outil 🕸 Déformer : Flèches (+Maj)', 'Déplacer les sommets sélectionnés de 1 px (10 px)'],
  ['Outil 🕸 Déformer : Suppr / Alt+clic', 'Remettre la sélection au repos / retirer le point souple (ne supprime jamais le calque)'],
  ['Outil 🕸 Déformer : Échap', 'Désélectionner, puis quitter l’outil'],
  ['Outil 🦴 Squelette (créer) : glisser', 'Tracer un os ; partir de l’extrémité d’un os pour y accrocher le suivant'],
  ['Outil 🦴 Squelette (poser) : glisser / Maj', 'Faire pivoter l’os autour de son articulation / par pas de 15°'],
  ['Outil 🦴 Squelette (poser) : ← → (+Maj)', 'Rotation fine de l’os sélectionné, 1° (10°)'],
  ['Outil 🦴 Squelette (poids) : glisser / Alt', 'Renforcer / diminuer l’influence de l’os sélectionné'],
  ['Outil 🦴 Squelette : Suppr / Échap', 'Supprimer l’os (pose : le remettre au repos ; jamais le calque) / désélectionner, puis quitter'],
];
