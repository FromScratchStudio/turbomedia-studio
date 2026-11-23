import { useEffect, useRef, useState } from 'react';
import type { Asset } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { formatTime } from '../components/format';
import { notifyError } from '../components/notify';
import { importFiles } from '../services/assetImport';
import { useClock, useSession } from '../state/context';

type Phase = 'idle' | 'requesting' | 'recording' | 'recorded' | 'error';

const MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return MIME_CANDIDATES.find((type) => MediaRecorder.isTypeSupported(type));
}

function extensionFor(mimeType: string): string {
  if (mimeType.includes('ogg')) return 'ogg';
  if (mimeType.includes('mp4')) return 'm4a';
  return 'webm';
}

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

interface Preview {
  url: string;
  blob: Blob;
  mimeType: string;
}

/**
 * Enregistre une voix off ou un dialogue depuis le micro et l'ajoute comme nouvel asset audio.
 * La lecture de la timeline peut tourner en même temps (transport dans ce dialogue) pour
 * enregistrer en synchro avec l'image ou les autres pistes ; le calque est inséré à l'instant où
 * l'enregistrement a réellement démarré, pas à la tête de lecture au moment de la validation.
 */
export function RecordDialog({ onClose, onCreate }: { onClose: () => void; onCreate: (asset: Asset, start: number) => void }) {
  const { files, clock } = useSession();
  const { time, playing } = useClock();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startRef = useRef(0);
  const recordedAtRef = useRef(0);
  const rafRef = useRef(0);
  const intervalRef = useRef(0);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  /** Coupe le micro et libère les ressources ; n'appeler qu'une fois le dernier `dataavailable` reçu
   *  (sinon le blob final peut être tronqué et silencieux — voir `onstop`). */
  const stopCapture = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    cancelAnimationFrame(rafRef.current);
    window.clearInterval(intervalRef.current);
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  };

  // Nettoyage à la fermeture du dialogue (croix, Échap, fermeture de l'éditeur) quelle que soit la phase en
  // cours ; la prise en cours est abandonnée, donc on peut couper le micro immédiatement sans attendre `onstop`.
  useEffect(
    () => () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
      stopCapture();
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    },
    [],
  );

  const meter = (analyser: AnalyserNode) => {
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += (v - 128) ** 2;
      setLevel(Math.min(1, Math.sqrt(sum / data.length) / 48));
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Micro indisponible : contexte non sécurisé (HTTPS requis) ou navigateur non compatible.');
      setPhase('error');
      return;
    }
    setError('');
    setPhase('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickMimeType();
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        const type = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type });
        const url = URL.createObjectURL(blob);
        previewUrlRef.current = url;
        setPreview({ url, blob, mimeType: type });
        setPhase('recorded');
        // On ne coupe le micro qu'une fois le blob final constitué : si on arrêtait les pistes dès le
        // clic sur « Arrêter », l'encodeur n'a pas forcément eu le temps de vider son dernier paquet et
        // le fichier obtenu peut être tronqué ou silencieux.
        stopCapture();
      };

      const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        audioCtxRef.current = ctx;
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        ctx.createMediaStreamSource(stream).connect(analyser);
        meter(analyser);
      }

      startRef.current = performance.now();
      recordedAtRef.current = clock.time;
      setElapsed(0);
      intervalRef.current = window.setInterval(() => setElapsed(performance.now() - startRef.current), 100);
      recorder.start();
      setPhase('recording');
    } catch (err) {
      stopCapture();
      setError(err instanceof Error ? err.message : 'Micro inaccessible.');
      setPhase('error');
    }
  };

  /** Arrête proprement : les pistes ne sont coupées que dans `onstop`, une fois les données récupérées. */
  const stop = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop();
  };

  const restart = () => {
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
    setPreview(null);
    setElapsed(0);
    setLevel(0);
    setPhase('idle');
  };

  const confirm = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const ext = extensionFor(preview.mimeType);
      const file = new File([preview.blob], `voix-off-${Date.now()}.${ext}`, { type: preview.mimeType });
      const { assets, rejected } = await importFiles([file], files);
      if (rejected.length > 0 || !assets[0]) throw new Error('Format audio non pris en charge par le navigateur');
      onCreate(assets[0], recordedAtRef.current);
    } catch (err) {
      notifyError(err, 'Enregistrement');
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    stop();
    onClose();
  };

  return (
    <Dialog
      title="Enregistrer depuis le micro"
      onClose={close}
      footer={
        <>
          <button type="button" onClick={close}>
            {phase === 'recorded' ? 'Annuler' : 'Fermer'}
          </button>
          {phase === 'recorded' && (
            <>
              <button type="button" onClick={restart} disabled={busy}>
                Recommencer
              </button>
              <button type="button" className="primary" onClick={() => void confirm()} disabled={busy}>
                {busy ? 'Ajout…' : 'Utiliser cette prise'}
              </button>
            </>
          )}
        </>
      }
    >
      {(phase === 'idle' || phase === 'recording') && (
        <div className="recorder__transport">
          <button type="button" className="icon-button" onClick={() => clock.toggle()} title="Lecture / pause de la timeline">
            {playing ? '⏸' : '▶'}
          </button>
          <span className="recorder__transport-time">{formatTime(time)}</span>
          <span className="hint">Lance la lecture pour enregistrer en synchro avec la timeline.</span>
        </div>
      )}

      {phase === 'idle' && (
        <>
          <p className="hint">Enregistre une voix off ou un dialogue depuis le microphone ; la piste sera insérée à l’instant où l’enregistrement démarre.</p>
          <button type="button" className="primary" onClick={() => void start()}>
            ⏺ Démarrer l’enregistrement
          </button>
        </>
      )}

      {phase === 'requesting' && <p className="hint">Autorisation du microphone…</p>}

      {phase === 'recording' && (
        <div className="recorder">
          <div className="recorder__status">
            <span className="recorder__dot" />
            <span className="recorder__time">{formatElapsed(elapsed)}</span>
          </div>
          <div className="recorder__meter">
            <div className="recorder__meter-fill" style={{ width: `${Math.round(level * 100)}%` }} />
          </div>
          <button type="button" className="primary" onClick={stop}>
            ⏹ Arrêter
          </button>
        </div>
      )}

      {phase === 'recorded' && preview && (
        <div className="recorder">
          <p className="hint">
            Durée : {formatElapsed(elapsed)} · sera inséré à {formatTime(recordedAtRef.current)}
          </p>
          <audio controls src={preview.url} />
        </div>
      )}

      {phase === 'error' && (
        <>
          <p className="hint recorder__error">{error || 'Micro inaccessible.'}</p>
          <button type="button" onClick={() => void start()}>
            Réessayer
          </button>
        </>
      )}
    </Dialog>
  );
}
