import { useEffect, useRef, useState } from 'react';
import { TurboMediaPlayer, type PlaybackMode, type PlayerEvent, type PlayerState } from '@turbomedia/player';
import { Dialog } from '../components/Dialog';
import { currentTheme, useTheme } from '../components/theme';
import { useSession } from '../state/context';

const STATUS_EVENTS: PlayerEvent[] = ['play', 'pause', 'step', 'sequencechange', 'end'];

/**
 * Aperçu avec le moteur de rendu réel (le même que dans l'export) :
 * ce que l'on voit ici est exactement ce que verra le lecteur final.
 */
export function PreviewModal({ onClose }: { onClose: () => void }) {
  const { store, assetUrls, clock } = useSession();
  const hostRef = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<PlaybackMode>('step');
  const [fromCurrent, setFromCurrent] = useState(true);
  const [status, setStatus] = useState<PlayerState | null>(null);
  const [ended, setEnded] = useState(false);
  const theme = useTheme();
  const playerRef = useRef<TurboMediaPlayer | null>(null);

  useEffect(() => {
    clock.pause();
    const { project, sequenceId } = store.getState();
    const player = new TurboMediaPlayer(hostRef.current!, project, {
      mode,
      sequence: fromCurrent ? sequenceId : 0,
      // L'ouverture de l'aperçu est déjà un geste utilisateur : le son est autorisé.
      startOverlay: false,
      resolveUrl: assetUrls.resolve,
      // L'habillage de l'aperçu suit le thème de l'éditeur (voir l'effet ci-dessous pour les bascules).
      theme: currentTheme(),
    });
    playerRef.current = player;
    player.root.focus();
    setEnded(false);
    const unsubscribers = STATUS_EVENTS.map((event) =>
      player.on(event, (state) => {
        setStatus(state);
        setEnded(event === 'end');
      }),
    );
    setStatus(player.state);
    return () => {
      unsubscribers.forEach((off) => off());
      player.destroy();
      playerRef.current = null;
    };
  }, [mode, fromCurrent, store, assetUrls, clock]);

  // Bascule du thème de l'éditeur pendant l'aperçu : appliquée au player sans le recréer (lecture conservée).
  useEffect(() => playerRef.current?.setTheme(theme), [theme]);

  return (
    <Dialog title="Aperçu" onClose={onClose} className="dialog--preview" floating>
      <div className="preview__options">
        <label>
          Lecture
          <select value={mode} onChange={(e) => setMode(e.target.value as PlaybackMode)}>
            <option value="step">Pas à pas (turbomédia)</option>
            <option value="continuous">Continue</option>
          </select>
        </label>
        <label className="checkbox">
          <input type="checkbox" checked={fromCurrent} onChange={(e) => setFromCurrent(e.target.checked)} />
          Commencer à la séquence active
        </label>
        <span className="spacer" />
        {status && (
          <span className="muted">
            Séquence {status.sequenceIndex + 1}/{status.sequenceCount} · étape {status.step}/{status.stepCount}
            {ended ? ' · fin' : ''}
          </span>
        )}
      </div>
      <div ref={hostRef} className="preview__stage" />
      <p className="hint">Clic, Espace ou → : avancer · ← : revenir · F : plein écran · Échap : fermer</p>
    </Dialog>
  );
}
