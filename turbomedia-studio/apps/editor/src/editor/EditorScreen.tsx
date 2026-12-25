import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { SINGLE_PANEL_MAX_WIDTH, useDisplay } from '../components/display';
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
import { StoryboardEditor } from './StoryboardEditor';
import { Timeline } from './Timeline';
import { TopBar, type SidePanel } from './TopBar';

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
/** Tablette : timeline plus basse au départ (la scène a besoin de la hauteur, surtout en paysage). */
const TABLET_TIMELINE_HEIGHT = 200;
/** Barre de redimensionnement de la timeline : fine à la souris, plus épaisse au doigt (et en tablette, où elle porte le bouton masquer/afficher). */
const RESIZE_BAR = { compact: 6, comfortable: 14, tablet: 28 } as const;

/** Colonnes de la zone centrale en tablette : la scène, et les panneaux latéraux ouverts. */
export function tabletColumns(panels: Record<SidePanel, boolean>): string {
  return [panels.assets ? 'minmax(220px, 280px)' : '', 'minmax(0, 1fr)', panels.inspector ? 'minmax(260px, 320px)' : ''].filter(Boolean).join(' ');
}

/**
 * Ouvre/ferme un panneau latéral en tablette. Sur un écran étroit (portrait), un seul panneau tient à côté
 * de la scène : ouvrir l'un ferme l'autre.
 */
export function togglePanel(panels: Record<SidePanel, boolean>, panel: SidePanel, width: number): Record<SidePanel, boolean> {
  const open = !panels[panel];
  const next = { ...panels, [panel]: open };
  if (open && width < SINGLE_PANEL_MAX_WIDTH) next[panel === 'assets' ? 'inspector' : 'assets'] = false;
  return next;
}

export function EditorScreen({ opened, mode, onClose }: Props) {
  const { session, autosaver } = useMemo(() => createSession(opened, mode), [opened, mode]);
  const [editorMode, setEditorMode] = useState<'turbomedia' | 'storyboard'>(() => (opened.project.projectType === 'storyboard' ? 'storyboard' : 'turbomedia'));
  const [overlay, setOverlay] = useState<'preview' | 'export' | 'mixer' | 'sampler' | null>(null);
  const display = useDisplay();
  const tablet = display.layout === 'tablet';
  const [timelineHeight, setTimelineHeight] = useState(() => (tablet ? TABLET_TIMELINE_HEIGHT : DEFAULT_TIMELINE_HEIGHT));
  const [timelineOpen, setTimelineOpen] = useState(true);
  // Tablette : propriétés ouvertes d'emblée s'il reste assez de place pour la scène, ressources à la demande.
  const [panels, setPanels] = useState<Record<SidePanel, boolean>>(() => ({ assets: false, inspector: display.env.width >= SINGLE_PANEL_MAX_WIDTH }));
  const narrow = display.env.width < SINGLE_PANEL_MAX_WIDTH;
  useEffect(() => {
    // Rotation en portrait avec les deux panneaux ouverts : on garde les propriétés.
    if (narrow) setPanels((p) => (p.assets && p.inspector ? { ...p, assets: false } : p));
  }, [narrow]);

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

  const resizeBar = tablet ? RESIZE_BAR.tablet : RESIZE_BAR[display.density];
  const timelineRow = tablet && !timelineOpen ? 0 : timelineHeight;
  const className = ['editor', tablet ? 'editor--tablet' : '', tablet && !timelineOpen ? 'editor--timeline-closed' : ''].filter(Boolean).join(' ');

  return (
    <SessionProvider session={session}>
      {editorMode === 'storyboard' ? (
        <StoryboardEditor onClose={close} onSwitchToTurbo={() => setEditorMode('turbomedia')} />
      ) : (
        <div className={className} style={{ gridTemplateRows: `auto minmax(0, 1fr) ${resizeBar}px ${timelineRow}px` }}>
          <TopBar
            onClose={close}
            onPreview={() => setOverlay('preview')}
            onStoryboard={opened.project.storyboard || opened.project.projectType === 'storyboard' ? () => setEditorMode('storyboard') : undefined}
            onExport={() => setOverlay('export')}
            onMixer={() => setOverlay('mixer')}
            onSampler={() => setOverlay('sampler')}
            layout={display.layout}
            panels={panels}
            onTogglePanel={(panel) => setPanels((p) => togglePanel(p, panel, display.env.width))}
          />
          {tablet ? (
            <div className="editor__main" style={{ gridTemplateColumns: tabletColumns(panels) }}>
              {panels.assets && <AssetPanel />}
              <StageCanvas />
              {panels.inspector && <Inspector />}
            </div>
          ) : (
            <div className="editor__main">
              <AssetPanel />
              <StageCanvas />
              <Inspector />
            </div>
          )}
          {tablet ? (
            <div className="editor__resize editor__resize--tablet" onPointerDown={timelineOpen ? onResizeTimeline : undefined} title={timelineOpen ? 'Glisser pour redimensionner la timeline' : undefined}>
              {timelineOpen && <span className="editor__grip" aria-hidden />}
              <button type="button" className="editor__timeline-toggle" onPointerDown={(e) => e.stopPropagation()} onClick={() => setTimelineOpen((o) => !o)} aria-expanded={timelineOpen}>
                {timelineOpen ? '▾ Masquer la timeline' : '▴ Afficher la timeline'}
              </button>
            </div>
          ) : (
            <div className="editor__resize" onPointerDown={onResizeTimeline} title="Glisser pour redimensionner la timeline" />
          )}
          <Timeline />
          {overlay === 'preview' && <PreviewModal onClose={() => setOverlay(null)} />}
          {overlay === 'export' && <ExportDialog onClose={() => setOverlay(null)} />}
          {overlay === 'mixer' && <MixerPanel onClose={() => setOverlay(null)} />}
          {overlay === 'sampler' && <SamplerDialog onClose={() => setOverlay(null)} />}
        </div>
      )}
    </SessionProvider>
  );
}
