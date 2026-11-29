import { sessionStore } from './idb';
import type { ProjectRef, StorageMode } from './types';

/**
 * Dernier projet ouvert, pour reprendre la session à la réouverture de l'application (ex. un onglet
 * Safari déchargé en arrière-plan sur iPad, ou l'application relancée) plutôt que de toujours
 * retomber sur l'écran d'accueil. Stocké dans IndexedDB (disponible quel que soit le mode de
 * stockage actif, y compris en mode `server`/`browser`) ; best-effort — un échec de lecture/écriture
 * (IndexedDB indisponible, navigation privée restrictive…) dégrade simplement vers l'écran d'accueil
 * habituel, sans bloquer le reste de l'application.
 */
export interface AppSession {
  mode: StorageMode;
  ref: ProjectRef;
}

export async function getLastSession(): Promise<AppSession | null> {
  try {
    // `sessionStore` ajoute un `id` technique ('current') côté stockage, absent de `AppSession` : on l'ignore à la lecture.
    const state = await sessionStore.get<AppSession & { id?: string }>();
    if (!state) return null;
    return { mode: state.mode, ref: state.ref };
  } catch {
    return null;
  }
}

export async function rememberSession(mode: StorageMode, ref: ProjectRef): Promise<void> {
  try {
    await sessionStore.put<AppSession>({ mode, ref });
  } catch {
    // Reprise de session best-effort : une écriture en échec n'empêche pas de continuer à travailler.
  }
}

export async function forgetSession(): Promise<void> {
  try {
    await sessionStore.clear();
  } catch {
    // idem
  }
}
