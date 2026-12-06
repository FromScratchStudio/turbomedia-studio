import type { Project } from '@turbomedia/core';
import { createActions } from '../src/state/actions';
import { AssetUrlCache } from '../src/state/assetUrls';
import { ClipEditStore } from '../src/state/clipEdit';
import { PlaybackClock } from '../src/state/clock';
import type { EditorSession } from '../src/state/context';
import { RigToolStore } from '../src/state/rigTool';
import { EditorStore } from '../src/state/store';
import { ThumbnailCache } from '../src/state/thumbnails';
import { WarpToolStore } from '../src/state/warpTool';
import type { ProjectFiles } from '../src/storage/types';

/** Fichiers factices : les tests d'outils de la scène n'écrivent rien sur disque. */
export function fakeFiles(): ProjectFiles {
  return {
    readText: () => Promise.reject(new Error('non utilisé')),
    writeText: () => Promise.resolve(),
    readBlob: () => Promise.reject(new Error('non utilisé')),
    writeBlob: () => Promise.resolve(),
    deleteBlob: () => Promise.resolve(),
    fileUrl: () => Promise.resolve('blob:fake'),
    listFiles: () => Promise.resolve([]),
    dispose: () => undefined,
  };
}

/** Session d'éditeur complète (magasin, horloge, outils) autour d'un projet, comme `EditorScreen`. */
export function createTestSession(project: Project): EditorSession {
  const store = new EditorStore(project);
  const clock = new PlaybackClock();
  clock.setDuration(10_000);
  const files = fakeFiles();
  return {
    ref: { id: 'p', title: project.title, location: 'mémoire', updatedAt: project.updatedAt },
    mode: 'browser',
    files,
    store,
    clock,
    assetUrls: new AssetUrlCache(files),
    thumbnails: new ThumbnailCache(),
    actions: createActions(store, clock),
    warp: new WarpToolStore(),
    rig: new RigToolStore(),
    clipEdit: new ClipEditStore(),
    saveNow: () => Promise.resolve(),
  };
}
