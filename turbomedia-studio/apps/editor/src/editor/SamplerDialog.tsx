import { useEffect, useRef, useState } from 'react';
import { addAsset, type Asset } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { NumberField } from '../components/fields';
import { notify, notifyError } from '../components/notify';
import { importFiles } from '../services/assetImport';
import { SamplerEngine } from '../services/sampler/engine';
import { addBar, barCount, clearPattern, createDefaultPads, PAD_COUNT, removeBar, STEPS_PER_BAR, toggleStep, type Pad, type PadSource } from '../services/sampler/pads';
import { renderPattern } from '../services/sampler/render';
import { SYNTH_IDS, SYNTH_LABELS, type SynthId } from '../services/sampler/synths';
import { audioBufferToWav } from '../services/sampler/wav';
import { useEditor, useSession } from '../state/context';

/** Touches façon MPC : deux rangées QWERTY pour « jouer au doigt » les 16 pads. */
const MPC_KEYS = ['1', '2', '3', '4', 'q', 'w', 'e', 'r', 'a', 's', 'd', 'f', 'z', 'x', 'c', 'v'];

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
}

function sourceKey(source: PadSource | null): string {
  if (!source) return '';
  return source.kind === 'synth' ? `synth:${source.synth}` : `sample:${source.assetId}`;
}

function parseSourceKey(value: string): PadSource | null {
  if (!value) return null;
  const [kind, id] = value.split(':', 2) as [string, string];
  return kind === 'synth' ? { kind: 'synth', synth: id as SynthId } : { kind: 'sample', assetId: id };
}

/**
 * Sampleur à 16 pads : un séquenceur pas-à-pas (longueur libre, mesures ajoutables à la demande) et
 * une vue « MPC » de jeu en direct, qui partagent les mêmes 16 pads (instruments synthétiques de
 * base ou échantillons). Le motif vit dans ce dialogue (pas dans le projet) ; « Insérer dans la
 * timeline » le rend en un fichier audio réel, ajouté comme n'importe quel autre asset.
 */
export function SamplerDialog({ onClose }: { onClose: () => void }) {
  const { store, files, assetUrls, actions } = useSession();
  // `useEditor` (useSyncExternalStore) exige un sélecteur stable : filtrer ici, pas dans le
  // sélecteur lui-même (un `.filter()` y recréerait un tableau à chaque rendu → boucle infinie).
  const allAssets = useEditor((s) => s.project.assets);
  const assets = allAssets.filter((a) => a.type === 'audio');
  const [view, setView] = useState<'sequencer' | 'mpc'>('sequencer');
  const [pads, setPads] = useState<Pad[]>(createDefaultPads);
  const [bpm, setBpm] = useState(120);
  const [repeats, setRepeats] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(-1);
  const [busy, setBusy] = useState(false);

  const padsRef = useRef(pads);
  padsRef.current = pads;
  const bpmRef = useRef(bpm);
  bpmRef.current = bpm;
  const engineRef = useRef<SamplerEngine | null>(null);
  if (!engineRef.current) engineRef.current = new SamplerEngine(() => bpmRef.current, () => padsRef.current);

  useEffect(() => {
    const engine = engineRef.current!;
    engine.onStep = setCurrentStep;
    return () => engine.dispose();
  }, []);

  const togglePlay = () => {
    const engine = engineRef.current!;
    if (playing) {
      engine.stop();
      setPlaying(false);
      setCurrentStep(-1);
      return;
    }
    try {
      engine.start();
      setPlaying(true);
    } catch (error) {
      notifyError(error, 'Sampleur');
    }
  };

  const previewPad = (pad: Pad) => {
    try {
      engineRef.current!.preview(pad);
    } catch (error) {
      notifyError(error, 'Sampleur');
    }
  };

  /** Assigne une source déjà connue (instrument ou échantillon déjà importé dans le projet). */
  const setPadSource = async (padId: string, source: PadSource | null) => {
    const name = !source ? undefined : source.kind === 'synth' ? SYNTH_LABELS[source.synth] : assets.find((a) => a.id === source.assetId)?.name;
    setPads((list) => list.map((p) => (p.id === padId ? { ...p, source, name: name ?? p.name } : p)));
    if (source?.kind !== 'sample') return;
    const asset = assets.find((a) => a.id === source.assetId);
    if (!asset) return;
    try {
      await engineRef.current!.loadSample(asset.id, assetUrls.resolve(asset));
    } catch (error) {
      notifyError(error, 'Échantillon');
    }
  };

  /** Vue MPC : charge un fichier directement sur un pad (import + assignation en une étape). */
  const loadSampleOntoPad = async (padId: string, file: File) => {
    try {
      const { assets: imported, rejected } = await importFiles([file], files);
      const asset: Asset | undefined = imported[0];
      if (rejected.length > 0 || !asset) throw new Error('Format audio non pris en charge par le navigateur');
      store.updateProject((p) => addAsset(p, asset));
      await assetUrls.load([asset]);
      await engineRef.current!.loadSample(asset.id, assetUrls.resolve(asset));
      setPads((list) => list.map((p) => (p.id === padId ? { ...p, source: { kind: 'sample', assetId: asset.id }, name: asset.name } : p)));
      notify(`« ${asset.name} » chargé sur le pad`, 'success');
    } catch (error) {
      notifyError(error, 'Sampleur');
    }
  };

  const insertToTimeline = async () => {
    setBusy(true);
    try {
      const engine = engineRef.current!;
      for (const pad of pads) {
        if (pad.source?.kind !== 'sample' || engine.getSampleBuffers().has(pad.source.assetId)) continue;
        const assetId = pad.source.assetId;
        const asset = assets.find((a) => a.id === assetId);
        if (asset) await engine.loadSample(asset.id, assetUrls.resolve(asset));
      }
      const rendered = await renderPattern(pads, bpm, repeats, engine.getSampleBuffers());
      const wav = audioBufferToWav(rendered);
      const file = new File([wav], 'Motif sampleur.wav', { type: 'audio/wav' });
      const { assets: imported, rejected } = await importFiles([file], files);
      const newAsset = imported[0];
      if (rejected.length > 0 || !newAsset) throw new Error('Échec du rendu audio');
      store.updateProject((p) => addAsset(p, newAsset));
      await assetUrls.load([newAsset]);
      actions.addAssetLayer(newAsset);
      notify(`Motif inséré comme « ${newAsset.name} »`, 'success');
    } catch (error) {
      notifyError(error, 'Sampleur');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog title="Sampleur — 16 pads" onClose={onClose} wide className="sampler-dialog">
      <div className="sampler__tabs">
        <button type="button" className={view === 'sequencer' ? 'active' : ''} onClick={() => setView('sequencer')}>
          🎛 Séquenceur
        </button>
        <button type="button" className={view === 'mpc' ? 'active' : ''} onClick={() => setView('mpc')}>
          🥁 MPC (jeu en direct)
        </button>
      </div>

      <div className="sampler__transport">
        <button type="button" className="primary" onClick={togglePlay}>
          {playing ? '⏹ Stop' : '▶ Jouer'}
        </button>
        <label className="inline-field">
          BPM
          <NumberField value={bpm} precision={0} min={40} max={240} onCommit={setBpm} />
        </label>
        {view === 'sequencer' && (
          <>
            <label className="inline-field" title="Nombre de mesures du motif — sans limite, ajoutez-en autant que nécessaire">
              Mesures
              <button type="button" onClick={() => setPads((list) => removeBar(list))} disabled={busy || barCount(pads) <= 1}>
                −
              </button>
              <span className="sampler__bar-count">{barCount(pads)}</span>
              <button type="button" onClick={() => setPads((list) => addBar(list))} disabled={busy} title="Ajouter une mesure (16 pas)">
                + Mesure
              </button>
            </label>
            <label className="inline-field" title="Nombre de fois où le motif entier est répété au rendu — sans limite">
              Répétitions à l’export
              <NumberField value={repeats} precision={0} min={1} onCommit={setRepeats} />
            </label>
            <button type="button" onClick={() => setPads((list) => clearPattern(list))} disabled={busy}>
              🗑 Vider le motif
            </button>
          </>
        )}
        <div className="spacer" />
        <button type="button" className="primary" onClick={() => void insertToTimeline()} disabled={busy}>
          {busy ? 'Rendu…' : '⇩ Insérer dans la timeline'}
        </button>
      </div>

      {view === 'sequencer' ? (
        <SequencerView pads={pads} assets={assets} playing={playing} currentStep={currentStep} onPreview={previewPad} onSetSource={setPadSource} onToggleStep={(padId, step) => setPads((list) => list.map((p) => (p.id === padId ? toggleStep(p, step) : p)))} onVolume={(padId, volume) => setPads((list) => list.map((p) => (p.id === padId ? { ...p, volume } : p)))} />
      ) : (
        <MpcView pads={pads} onPreview={previewPad} onLoadSample={loadSampleOntoPad} />
      )}

      <p className="hint">
        {PAD_COUNT} pads. Le motif n'est pas enregistré avec le projet — utilisez « Insérer dans la timeline » pour le conserver comme piste audio normale.
      </p>
    </Dialog>
  );
}

// ─── Vue séquenceur ─────────────────────────────────────────────────────────────

function SequencerView({
  pads,
  assets,
  playing,
  currentStep,
  onPreview,
  onSetSource,
  onToggleStep,
  onVolume,
}: {
  pads: Pad[];
  assets: Asset[];
  playing: boolean;
  currentStep: number;
  onPreview: (pad: Pad) => void;
  onSetSource: (padId: string, source: PadSource | null) => void;
  onToggleStep: (padId: string, step: number) => void;
  onVolume: (padId: string, volume: number) => void;
}) {
  return (
    <div className="sampler__grid">
      {pads.map((pad) => (
        <div key={pad.id} className="sampler__row">
          <button type="button" className="icon-button" onClick={() => onPreview(pad)} disabled={!pad.source} title="Écouter ce pad">
            ▶
          </button>
          <select className="sampler__source" value={sourceKey(pad.source)} onChange={(e) => void onSetSource(pad.id, parseSourceKey(e.target.value))}>
            <option value="">— {pad.name}</option>
            <optgroup label="Instruments synthétiques">
              {SYNTH_IDS.map((id) => (
                <option key={id} value={`synth:${id}`}>
                  {SYNTH_LABELS[id]}
                </option>
              ))}
            </optgroup>
            {assets.length > 0 && (
              <optgroup label="Échantillons du projet">
                {assets.map((a) => (
                  <option key={a.id} value={`sample:${a.id}`}>
                    {a.name}
                  </option>
                ))}
              </optgroup>
            )}
          </select>
          <input
            type="range"
            className="sampler__volume"
            min={0}
            max={1}
            step={0.05}
            value={pad.volume}
            title="Volume du pad"
            onChange={(e) => onVolume(pad.id, Number(e.target.value))}
          />
          <div className="sampler__steps">
            {pad.steps.map((on, step) => (
              <button
                key={step}
                type="button"
                className={`sampler__step${on ? ' sampler__step--on' : ''}${playing && step === currentStep ? ' sampler__step--playing' : ''}${step % STEPS_PER_BAR === 0 ? ' sampler__step--bar' : step % 4 === 0 ? ' sampler__step--beat' : ''}`}
                onClick={() => onToggleStep(pad.id, step)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Vue MPC (jeu en direct) ────────────────────────────────────────────────────

function MpcView({ pads, onPreview, onLoadSample }: { pads: Pad[]; onPreview: (pad: Pad) => void; onLoadSample: (padId: string, file: File) => void }) {
  const [hit, setHit] = useState<string | null>(null);
  const inputsRef = useRef<Record<string, HTMLInputElement | null>>({});

  const trigger = (pad: Pad) => {
    onPreview(pad);
    setHit(pad.id);
    window.setTimeout(() => setHit((id) => (id === pad.id ? null : id)), 120);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const index = MPC_KEYS.indexOf(e.key.toLowerCase());
      const pad = index >= 0 ? pads[index] : undefined;
      if (pad) trigger(pad);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pads]);

  return (
    <div className="mpc">
      <div className="mpc__grid">
        {pads.map((pad, i) => (
          <div
            key={pad.id}
            className={`mpc__pad${hit === pad.id ? ' mpc__pad--hit' : ''}${!pad.source ? ' mpc__pad--empty' : ''}`}
            onPointerDown={() => trigger(pad)}
            onDragOver={(e) => e.dataTransfer.types.includes('Files') && e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const file = e.dataTransfer.files[0];
              if (file) onLoadSample(pad.id, file);
            }}
          >
            <span className="mpc__pad-key">{MPC_KEYS[i]?.toUpperCase()}</span>
            <span className="mpc__pad-name">{pad.source ? pad.name : '— vide'}</span>
            <button
              type="button"
              className="mpc__pad-load"
              onClick={(e) => {
                e.stopPropagation();
                inputsRef.current[pad.id]?.click();
              }}
              title="Charger un échantillon sur ce pad"
            >
              📂
            </button>
            <input
              ref={(el) => {
                inputsRef.current[pad.id] = el;
              }}
              type="file"
              accept="audio/*"
              hidden
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) onLoadSample(pad.id, file);
                e.target.value = '';
              }}
            />
          </div>
        ))}
      </div>
      <p className="hint">
        Cliquez/touchez un pad (ou les touches 1234 / QWER / ASDF / ZXCV) pour le jouer. Glissez-déposez un fichier audio sur un pad, ou utilisez 📂, pour y charger directement
        un échantillon.
      </p>
    </div>
  );
}
