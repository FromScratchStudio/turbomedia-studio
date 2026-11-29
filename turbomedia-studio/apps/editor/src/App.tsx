import { useEffect, useMemo, useState } from 'react';
import { Toasts } from './components/Toasts';
import { EditorScreen } from './editor/EditorScreen';
import { HomeScreen, type ModeAvailability } from './screens/HomeScreen';
import { BrowserBackend, isBrowserModeSupported } from './storage/browserBackend';
import { IndexedDbBackend, isIndexedDbModeSupported } from './storage/idbBackend';
import { isServerAvailable, ServerBackend } from './storage/serverBackend';
import { forgetSession, getLastSession, rememberSession } from './storage/session';
import type { OpenedProject, StorageBackend, StorageMode } from './storage/types';

const MODE_KEY = 'tm.mode';

function createBackend(mode: StorageMode): StorageBackend {
  if (mode === 'server') return new ServerBackend();
  if (mode === 'indexeddb') return new IndexedDbBackend();
  return new BrowserBackend();
}

/** Mode préféré : dernier choix s'il est encore disponible, sinon le serveur, le navigateur, ou cet appareil. */
function preferredMode(availability: ModeAvailability): StorageMode | null {
  const saved = localStorage.getItem(MODE_KEY) as StorageMode | null;
  if (saved && availability[saved]) return saved;
  if (availability.server) return 'server';
  if (availability.browser) return 'browser';
  if (availability.indexeddb) return 'indexeddb';
  return null;
}

export function App() {
  const [availability, setAvailability] = useState<ModeAvailability | null>(null);
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [opened, setOpened] = useState<OpenedProject | null>(null);

  useEffect(() => {
    void (async () => {
      const detected: ModeAvailability = {
        server: await isServerAvailable(),
        browser: isBrowserModeSupported(),
        indexeddb: isIndexedDbModeSupported(),
      };
      setAvailability(detected);

      // Reprise de session : un projet laissé ouvert (onglet déchargé, app relancée…) se rouvre
      // directement plutôt que de retomber sur l'accueil. Best-effort : tout échec (projet supprimé,
      // permission de dossier perdue…) efface la session et retombe sur le choix habituel du mode.
      const session = await getLastSession();
      if (session && detected[session.mode]) {
        try {
          const opened = await createBackend(session.mode).openProject(session.ref);
          setMode(session.mode);
          setOpened(opened);
          return;
        } catch {
          await forgetSession();
        }
      }
      setMode(preferredMode(detected));
    })();
  }, []);

  const backend = useMemo(() => (mode ? createBackend(mode) : null), [mode]);

  const changeMode = (next: StorageMode) => {
    localStorage.setItem(MODE_KEY, next);
    setMode(next);
  };

  const openProject = (next: OpenedProject) => {
    if (mode) void rememberSession(mode, next.ref);
    setOpened(next);
  };

  const closeProject = () => {
    void forgetSession();
    setOpened(null);
  };

  let content;
  if (!availability) content = <div className="splash">Détection de l’environnement…</div>;
  else if (opened && mode) content = <EditorScreen key={opened.ref.id} opened={opened} mode={mode} onClose={closeProject} />;
  else content = <HomeScreen backend={backend} availability={availability} onModeChange={changeMode} onOpen={openProject} />;

  return (
    <>
      {content}
      <Toasts />
    </>
  );
}
