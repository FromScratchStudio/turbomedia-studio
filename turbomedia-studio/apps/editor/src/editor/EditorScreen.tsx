import { useEffect, useMemo, useState } from 'react';
import { notify, notifyError } from '../components/notify';
import { createActions } from '../state/actions';
import { AssetUrlCache } from '../state/assetUrls';
import { Autosaver } from '../state/autosave';
import { PlaybackClock } from '../state/clock';
import { selectSequence, SessionProvider, type EditorSession } from '../state/context';
import { EditorStore } from '../state/store';
import { ThumbnailCache } from '../state/thumbnails';
import type { OpenedProject, StorageMode } from '../storage/types';
import { AssetPanel } from './AssetPanel';
import { ExportDialog } from './ExportDialog';
import { Inspector } from './Inspector';
import { MixerPanel } from './MixerPanel';
import { PreviewModal } from './PreviewModal';
import { bindShortcuts } from './shortcuts';
import { StageCanvas } from './StageCanvas';
import { Timeline } from './Timeline';
import { TopBar } from './TopBar';

interface Props {
  opened: OpenedProject;
  mode: StorageMode;
  onClose: () => void;
}

function createSession(opened: OpenedProject, mode: StorageMode): { session: EditorSession; autosaver: Autosaver } {
  const store = new EditorStore(opened.project);
  const clock = new PlaybackClock();
  const autosaver = new Autosaver(store, opened.files, (error) => notifyError(error, 'Sauvegarde'));
  const session: EditorSession = {
    ref: opened.ref,
    mode,
    files: opened.files,
    store,
    clock,
    assetUrls: new AssetUrlCache(opened.files),
    thumbnails: new ThumbnailCache(),
    actions: createActions(store, clock),
    saveNow: () => autosaver.flush(),
  };
  return { session, autosaver };
}

export function EditorScreen({ opened, mode, onClose }: Props) {
  const { session, autosaver } = useMemo(() => createSession(opened, mode), [opened, mode]);
  const [overlay, setOverlay] = useState<'preview' | 'export' | 'mixer' | null>(null);

  useEffect(() => {
    void session.assetUrls.load(session.store.getState().project.assets).then((failed) => {
      if (failed.length > 0) notify(`Fichiers introuvables : ${failed.map((a) => a.name).join(', ')}`, 'error');
    });
  }, [session]);

  // Abonnements uniquement : ils sont réversibles (StrictMode monte/démonte deux fois en développement).
  useEffect(() => {
    const { store, clock } = session;
    const syncDuration = () => clock.setDuration(selectSequence(store.getState()).duration);
    syncDuration();
    const unsubscribeDuration = store.subscribe(syncDuration);
    const detachAutosave = autosaver.attach();
    const unbindShortcuts = bindShortcuts(session, { preview: () => setOverlay('preview') });
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!autosaver.hasPendingChanges) return;
      void autosaver.flush();
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);

    return () => {
      unsubscribeDuration();
      detachAutosave();
      unbindShortcuts();
      window.removeEventListener('beforeunload', onBeforeUnload);
      clock.pause();
    };
  }, [session, autosaver]);

  /** Fermeture explicite : sauvegarde puis libération des ressources (object URLs, horloge). */
  const close = async () => {
    session.clock.pause();
    await autosaver.flush();
    session.clock.dispose();
    session.files.dispose();
    onClose();
  };

  return (
    <SessionProvider session={session}>
      <div className="editor">
        <TopBar onClose={close} onPreview={() => setOverlay('preview')} onExport={() => setOverlay('export')} onMixer={() => setOverlay('mixer')} />
        <div className="editor__main">
          <AssetPanel />
          <StageCanvas />
          <Inspector />
        </div>
        <Timeline />
        {overlay === 'preview' && <PreviewModal onClose={() => setOverlay(null)} />}
        {overlay === 'export' && <ExportDialog onClose={() => setOverlay(null)} />}
        {overlay === 'mixer' && <MixerPanel onClose={() => setOverlay(null)} />}
      </div>
    </SessionProvider>
  );
}
