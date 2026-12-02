import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { startDrag } from '../components/drag';
import { notify, notifyError } from '../components/notify';
import { installTouchTracking } from '../components/touch';
import { createActions } from '../state/actions';
import { AssetUrlCache } from '../state/assetUrls';
import { Autosaver } from '../state/autosave';
import { PlaybackClock } from '../state/clock';
import { selectSequence, SessionProvider, type EditorSession } from '../state/context';
import { EditorStore } from '../state/store';
import { ThumbnailCache } from '../state/thumbnails';
import { ClipEditStore } from '../state/clipEdit';
import { RigToolStore } from '../state/rigTool';
import { WarpToolStore } from '../state/warpTool';
import type { OpenedProject, StorageMode } from '../storage/types';
import { AssetPanel } from './AssetPanel';
import { ExportDialog } from './ExportDialog';
import { Inspector } from './Inspector';
import { MixerPanel } from './MixerPanel';
import { PreviewModal } from './PreviewModal';
import { SamplerDialog } from './SamplerDialog';
import { bindShortcuts } from './shortcuts';
import { bindTouchGestures } from './touchGestures';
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
    warp: new WarpToolStore(),
    rig: new RigToolStore(),
    clipEdit: new ClipEditStore(),
    saveNow: () => autosaver.flush(),
  };
  return { session, autosaver };
}

const MIN_TIMELINE_HEIGHT = 160;
const DEFAULT_TIMELINE_HEIGHT = 280;

export function EditorScreen({ opened, mode, onClose }: Props) {
  const { session, autosaver } = useMemo(() => createSession(opened, mode), [opened, mode]);
  const [overlay, setOverlay] = useState<'preview' | 'export' | 'mixer' | 'sampler' | null>(null);
  const [timelineHeight, setTimelineHeight] = useState(DEFAULT_TIMELINE_HEIGHT);

  useEffect(() => {
    const { project } = session.store.getState();
    void session.assetUrls.load(project.assets).then((failed) => {
      if (failed.length > 0) notify(`Fichiers introuvables : ${failed.map((a) => a.name).join(', ')}`, 'error');
    });
    void session.assetUrls.load(project.customFonts).then((failed) => {
      if (failed.length > 0) notify(`Polices introuvables : ${failed.map((f) => f.name).join(', ')}`, 'error');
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
    const uninstallTouchTracking = installTouchTracking();
    const unbindTouchGestures = bindTouchGestures(session);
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
      uninstallTouchTracking();
      unbindTouchGestures();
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

  /** Glisser pour agrandir/réduire la timeline sans toucher au zoom temporel ni aux autres panneaux. */
  const onResizeTimeline = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    const start = timelineHeight;
    const max = window.innerHeight * 0.75;
    startDrag(e, (_dx, dy) => setTimelineHeight(Math.min(max, Math.max(MIN_TIMELINE_HEIGHT, start - dy))));
  };

  return (
    <SessionProvider session={session}>
      <div className="editor" style={{ gridTemplateRows: `auto minmax(0, 1fr) 6px ${timelineHeight}px` }}>
        <TopBar
          onClose={close}
          onPreview={() => setOverlay('preview')}
          onExport={() => setOverlay('export')}
          onMixer={() => setOverlay('mixer')}
          onSampler={() => setOverlay('sampler')}
        />
        <div className="editor__main">
          <AssetPanel />
          <StageCanvas />
          <Inspector />
        </div>
        <div className="editor__resize" onPointerDown={onResizeTimeline} title="Glisser pour redimensionner la timeline" />
        <Timeline />
        {overlay === 'preview' && <PreviewModal onClose={() => setOverlay(null)} />}
        {overlay === 'export' && <ExportDialog onClose={() => setOverlay(null)} />}
        {overlay === 'mixer' && <MixerPanel onClose={() => setOverlay(null)} />}
        {overlay === 'sampler' && <SamplerDialog onClose={() => setOverlay(null)} />}
      </div>
    </SessionProvider>
  );
}
