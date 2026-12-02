import { createContext, useContext, useSyncExternalStore, type ReactNode } from 'react';
import { findGroup, findLayer, findSequence, type Group, type Layer, type Sequence } from '@turbomedia/core';
import type { ProjectFiles, ProjectRef, StorageMode } from '../storage/types';
import type { EditorActions } from './actions';
import type { AssetUrlCache } from './assetUrls';
import type { ClockSnapshot, PlaybackClock } from './clock';
import type { EditorState, EditorStore } from './store';
import type { ThumbnailCache } from './thumbnails';
import type { ClipEditState, ClipEditStore } from './clipEdit';
import type { RigToolState, RigToolStore } from './rigTool';
import type { WarpToolState, WarpToolStore } from './warpTool';

export interface EditorSession {
  ref: ProjectRef;
  mode: StorageMode;
  files: ProjectFiles;
  store: EditorStore;
  clock: PlaybackClock;
  assetUrls: AssetUrlCache;
  thumbnails: ThumbnailCache;
  actions: EditorActions;
  /** État de l'outil de déformation (mode, sélection de points) — hors historique, voir `WarpToolStore`. */
  warp: WarpToolStore;
  /** État de l'outil Squelette (mode, os sélectionné, pinceau) — hors historique, voir `RigToolStore`. */
  rig: RigToolStore;
  /** Clip en cours d'édition (voir `ClipEditStore`) — hors historique. */
  clipEdit: ClipEditStore;
  /** Sauvegarde immédiate (Ctrl+S, sortie de l'éditeur). */
  saveNow: () => Promise<void>;
}

const SessionContext = createContext<EditorSession | null>(null);

export function SessionProvider({ session, children }: { session: EditorSession; children: ReactNode }) {
  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>;
}

export function useSession(): EditorSession {
  const session = useContext(SessionContext);
  if (!session) throw new Error('useSession doit être utilisé dans un SessionProvider');
  return session;
}

/** Sélecteur sur l'état de l'éditeur ; le sélecteur doit renvoyer une valeur stable (pas d'objet recréé). */
export function useEditor<T>(selector: (state: EditorState) => T): T {
  const { store } = useSession();
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()));
}

export function useClock(): ClockSnapshot {
  const { clock } = useSession();
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot);
}

export function useWarpTool(): WarpToolState {
  const { warp } = useSession();
  return useSyncExternalStore(warp.subscribe, warp.getSnapshot);
}

export function useRigTool(): RigToolState {
  const { rig } = useSession();
  return useSyncExternalStore(rig.subscribe, rig.getSnapshot);
}

export function useClipEdit(): ClipEditState {
  const { clipEdit } = useSession();
  return useSyncExternalStore(clipEdit.subscribe, clipEdit.getSnapshot);
}

export function useAssetUrlsVersion(): number {
  const { assetUrls } = useSession();
  return useSyncExternalStore(assetUrls.subscribe, assetUrls.getVersion);
}

export function useThumbnailsVersion(): number {
  const { thumbnails } = useSession();
  return useSyncExternalStore(thumbnails.subscribe, thumbnails.getVersion);
}

export const selectSequence = (state: EditorState): Sequence =>
  findSequence(state.project, state.sequenceId) ?? state.project.sequences[0]!;

export const selectLayer = (state: EditorState): Layer | undefined => findLayer(selectSequence(state), state.selectedLayerId);

export const selectGroup = (state: EditorState): Group | undefined => findGroup(selectSequence(state), state.selectedGroupId);
