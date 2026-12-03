/**
 * Catalogue des polices BD (~500 Ko de données) chargé À PART du reste de l'éditeur (morceau JS séparé,
 * téléchargé en tâche de fond au démarrage) : l'éditeur s'affiche sans l'attendre, et les textes passent
 * dans leur police dès qu'elle arrive (`font-display: swap`). Un seul chargement, partagé (captures, export).
 */
let pending: Promise<typeof import('@turbomedia/player/comic-fonts')> | null = null;

export function loadComicFonts(): Promise<typeof import('@turbomedia/player/comic-fonts')> {
  pending ??= import('@turbomedia/player/comic-fonts');
  return pending;
}
