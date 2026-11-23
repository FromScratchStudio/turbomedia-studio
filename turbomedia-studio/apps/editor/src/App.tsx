import { useEffect, useMemo, useState } from 'react';
import { Toasts } from './components/Toasts';
import { EditorScreen } from './editor/EditorScreen';
import { HomeScreen, type ModeAvailability } from './screens/HomeScreen';
import { BrowserBackend, isBrowserModeSupported } from './storage/browserBackend';
import { isServerAvailable, ServerBackend } from './storage/serverBackend';
import type { OpenedProject, StorageBackend, StorageMode } from './storage/types';

const MODE_KEY = 'tm.mode';

function createBackend(mode: StorageMode): StorageBackend {
  return mode === 'server' ? new ServerBackend() : new BrowserBackend();
}

/** Mode préféré : dernier choix s'il est encore disponible, sinon le serveur, sinon le navigateur. */
function preferredMode(availability: ModeAvailability): StorageMode | null {
  const saved = localStorage.getItem(MODE_KEY) as StorageMode | null;
  if (saved && availability[saved]) return saved;
  if (availability.server) return 'server';
  if (availability.browser) return 'browser';
  return null;
}

export function App() {
  const [availability, setAvailability] = useState<ModeAvailability | null>(null);
  const [mode, setMode] = useState<StorageMode | null>(null);
  const [opened, setOpened] = useState<OpenedProject | null>(null);

  useEffect(() => {
    void isServerAvailable().then((server) => {
      const detected = { server, browser: isBrowserModeSupported() };
      setAvailability(detected);
      setMode(preferredMode(detected));
    });
  }, []);

  const backend = useMemo(() => (mode ? createBackend(mode) : null), [mode]);

  const changeMode = (next: StorageMode) => {
    localStorage.setItem(MODE_KEY, next);
    setMode(next);
  };

  let content;
  if (!availability) content = <div className="splash">Détection de l’environnement…</div>;
  else if (opened && mode) content = <EditorScreen key={opened.ref.id} opened={opened} mode={mode} onClose={() => setOpened(null)} />;
  else content = <HomeScreen backend={backend} availability={availability} onModeChange={changeMode} onOpen={setOpened} />;

  return (
    <>
      {content}
      <Toasts />
    </>
  );
}
