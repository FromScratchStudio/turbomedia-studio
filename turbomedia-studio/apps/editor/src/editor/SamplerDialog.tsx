import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { addAsset, type Asset } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { NumberField } from '../components/fields';
import { formatTime } from '../components/format';
import { notify, notifyError } from '../components/notify';
import { importFiles } from '../services/assetImport';
import { SamplerEngine } from '../services/sampler/engine';
import { formatNote, MAX_OCTAVE, MIN_OCTAVE, NOTE_NAMES, parseNote, type NoteName } from '../services/sampler/notes';
import {
  addBar,
  barCount,
  clearPattern,
  clearStep,
  createDefaultPads,
  DURATION_LABELS,
  DURATION_STEPS,
  PAD_COUNT,
  removeBar,
  setStepDuration,
  setStepNote,
  STEPS_PER_BAR,
  toggleStep,
  type Pad,
  type PadSource,
  type StepNote,
} from '../services/sampler/pads';
import { renderPattern } from '../services/sampler/render';
import { addSliceMarker, computePeaks, equalSliceMarkers, extractSlice, moveSliceMarker, slicesFromMarkers, toggleSliceMarker, type SliceRange } from '../services/sampler/slicer';
import { startDrag } from '../components/drag';
import { SYNTH_CATEGORIES, SYNTH_LABELS, type SynthId } from '../services/sampler/synths';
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
  const [view, setView] = useState<'sequencer' | 'mpc' | 'slicer'>('sequencer');
  const [pads, setPads] = useState<Pad[]>(createDefaultPads);
  const [bpm, setBpm] = useState(120);
  const [repeats, setRepeats] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [currentStep, setCurrentStep] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [selectedStep, setSelectedStep] = useState<{ padId: string; step: number } | null>(null);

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

  const previewPad = (pad: Pad, cell?: StepNote) => {
    try {
      if (cell) engineRef.current!.preview(pad, cell);
      else engineRef.current!.preview(pad);
    } catch (error) {
      notifyError(error, 'Sampleur');
    }
  };

  /** Clic sur un pas : active (note/durée par défaut) s'il était inactif, puis le sélectionne pour édition. */
  const onStepClick = (padId: string, step: number) => {
    const pad = pads.find((p) => p.id === padId);
    if (!pad) return;
    if (!pad.steps[step]) setPads((list) => list.map((p) => (p.id === padId ? toggleStep(p, step) : p)));
    setSelectedStep({ padId, step });
  };

  const updateSelectedStep = (fn: (pad: Pad, step: number) => Pad) => {
    if (!selectedStep) return;
    const { padId, step } = selectedStep;
    setPads((list) => list.map((p) => (p.id === padId ? fn(p, step) : p)));
  };

  const selectedPad = selectedStep ? pads.find((p) => p.id === selectedStep.padId) : undefined;
  const selectedCell = selectedPad && selectedStep ? selectedPad.steps[selectedStep.step] : undefined;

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

  /** Importe un fichier comme nouvel asset du projet (étape commune au chargement MPC et au slicer). */
  const importAsset = async (file: File): Promise<Asset> => {
    const { assets: imported, rejected } = await importFiles([file], files);
    const asset = imported[0];
    if (rejected.length > 0 || !asset) throw new Error('Format audio non pris en charge par le navigateur');
    store.updateProject((p) => addAsset(p, asset));
    await assetUrls.load([asset]);
    return asset;
  };

  /** Assigne un asset déjà importé à un pad (charge aussi son tampon dans le moteur). */
  const assignAssetToPad = async (padId: string, asset: Asset) => {
    await engineRef.current!.loadSample(asset.id, assetUrls.resolve(asset));
    setPads((list) => list.map((p) => (p.id === padId ? { ...p, source: { kind: 'sample', assetId: asset.id }, name: asset.name } : p)));
  };

  const sendAssetToTimeline = (asset: Asset) => {
    actions.addAssetLayer(asset);
    notify(`« ${asset.name} » ajouté à la timeline`, 'success');
  };

  /** Vue MPC : charge un fichier directement sur un pad (import + assignation en une étape). */
  const loadSampleOntoPad = async (padId: string, file: File) => {
    try {
      const asset = await importAsset(file);
      await assignAssetToPad(padId, asset);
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
        <button
          type="button"
          className={view === 'mpc' ? 'active' : ''}
          onClick={() => {
            setView('mpc');
            setSelectedStep(null);
          }}
        >
          🥁 MPC (jeu en direct)
        </button>
        <button
          type="button"
          className={view === 'slicer' ? 'active' : ''}
          onClick={() => {
            setView('slicer');
            setSelectedStep(null);
          }}
        >
          ✂ Slicer
        </button>
      </div>

      {view !== 'slicer' && (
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
                <button
                  type="button"
                  onClick={() => {
                    setPads((list) => removeBar(list));
                    setSelectedStep(null);
                  }}
                  disabled={busy || barCount(pads) <= 1}
                >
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
              <button
                type="button"
                onClick={() => {
                  setPads((list) => clearPattern(list));
                  setSelectedStep(null);
                }}
                disabled={busy}
              >
                🗑 Vider le motif
              </button>
            </>
          )}
          <div className="spacer" />
          <button type="button" className="primary" onClick={() => void insertToTimeline()} disabled={busy}>
            {busy ? 'Rendu…' : '⇩ Insérer dans la timeline'}
          </button>
        </div>
      )}

      {view === 'sequencer' && (
        <>
          <SequencerView
            pads={pads}
            assets={assets}
            playing={playing}
            currentStep={currentStep}
            selectedStep={selectedStep}
            onPreview={previewPad}
            onSetSource={setPadSource}
            onStepClick={onStepClick}
            onVolume={(padId, volume) => setPads((list) => list.map((p) => (p.id === padId ? { ...p, volume } : p)))}
          />
          {selectedPad && selectedStep && selectedCell && (
            <StepEditor
              pad={selectedPad}
              step={selectedStep.step}
              cell={selectedCell}
              onNote={(note) => updateSelectedStep((p, step) => setStepNote(p, step, note))}
              onDuration={(duration) => updateSelectedStep((p, step) => setStepDuration(p, step, duration))}
              onPreview={() => previewPad(selectedPad, selectedCell)}
              onClear={() => {
                updateSelectedStep(clearStep);
                setSelectedStep(null);
              }}
              onClose={() => setSelectedStep(null)}
            />
          )}
        </>
      )}
      {view === 'mpc' && <MpcView pads={pads} onPreview={previewPad} onLoadSample={loadSampleOntoPad} />}
      {view === 'slicer' && (
        <SlicerView
          assets={assets}
          pads={pads}
          engineRef={engineRef}
          onImportAsset={importAsset}
          onAssignToPad={assignAssetToPad}
          onSendToTimeline={sendAssetToTimeline}
        />
      )}

      {view !== 'slicer' && (
        <p className="hint">
          {PAD_COUNT} pads{view === 'sequencer' && ' · cliquez un pas pour choisir sa note, son octave et sa durée'}. Le motif n'est pas enregistré avec le projet — utilisez
          « Insérer dans la timeline » pour le conserver comme piste audio normale.
        </p>
      )}
    </Dialog>
  );
}

// ─── Vue séquenceur ─────────────────────────────────────────────────────────────

function SequencerView({
  pads,
  assets,
  playing,
  currentStep,
  selectedStep,
  onPreview,
  onSetSource,
  onStepClick,
  onVolume,
}: {
  pads: Pad[];
  assets: Asset[];
  playing: boolean;
  currentStep: number;
  selectedStep: { padId: string; step: number } | null;
  onPreview: (pad: Pad) => void;
  onSetSource: (padId: string, source: PadSource | null) => void;
  onStepClick: (padId: string, step: number) => void;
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
            {SYNTH_CATEGORIES.map(([category, ids]) => (
              <optgroup key={category} label={category}>
                {ids.map((id) => (
                  <option key={id} value={`synth:${id}`}>
                    {SYNTH_LABELS[id]}
                  </option>
                ))}
              </optgroup>
            ))}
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
            {pad.steps.map((cell, step) => (
              <button
                key={step}
                type="button"
                className={`sampler__step${cell ? ' sampler__step--on' : ''}${cell && cell.duration > 4 ? ' sampler__step--long' : ''}${playing && step === currentStep ? ' sampler__step--playing' : ''}${selectedStep?.padId === pad.id && selectedStep.step === step ? ' sampler__step--selected' : ''}${step % STEPS_PER_BAR === 0 ? ' sampler__step--bar' : step % 4 === 0 ? ' sampler__step--beat' : ''}`}
                title={cell ? `${cell.note} · ${DURATION_LABELS[cell.duration] ?? cell.duration}` : 'Pas inactif'}
                onClick={() => onStepClick(pad.id, step)}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Éditeur d'un pas (note/octave/durée) ────────────────────────────────────────

const OCTAVES = Array.from({ length: MAX_OCTAVE - MIN_OCTAVE + 1 }, (_, i) => MIN_OCTAVE + i);

function StepEditor({
  pad,
  step,
  cell,
  onNote,
  onDuration,
  onPreview,
  onClear,
  onClose,
}: {
  pad: Pad;
  step: number;
  cell: StepNote;
  onNote: (note: string) => void;
  onDuration: (duration: number) => void;
  onPreview: () => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const { name, octave } = parseNote(cell.note);
  return (
    <div className="sampler__step-editor">
      <strong>
        {pad.name} — pas {step + 1}
      </strong>
      <label className="inline-field">
        Note
        <select value={name} onChange={(e) => onNote(formatNote(e.target.value as NoteName, octave))}>
          {NOTE_NAMES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>
      <label className="inline-field">
        Octave
        <select value={octave} onChange={(e) => onNote(formatNote(name, Number(e.target.value)))}>
          {OCTAVES.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      </label>
      <label className="inline-field">
        Durée
        <select value={cell.duration} onChange={(e) => onDuration(Number(e.target.value))}>
          {DURATION_STEPS.map((d) => (
            <option key={d} value={d}>
              {DURATION_LABELS[d]}
            </option>
          ))}
        </select>
      </label>
      <button type="button" onClick={onPreview} title="Écouter ce pas avec sa note et sa durée exactes">
        ▶ Écouter
      </button>
      <button type="button" onClick={onClear}>
        ✕ Retirer ce pas
      </button>
      <button type="button" onClick={onClose}>
        Fermer
      </button>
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

// ─── Vue Slicer (découpage d'un fichier audio en sections réutilisables) ────────

function SlicerView({
  assets,
  pads,
  engineRef,
  onImportAsset,
  onAssignToPad,
  onSendToTimeline,
}: {
  assets: Asset[];
  pads: Pad[];
  engineRef: { current: SamplerEngine | null };
  onImportAsset: (file: File) => Promise<Asset>;
  onAssignToPad: (padId: string, asset: Asset) => Promise<void>;
  onSendToTimeline: (asset: Asset) => void;
}) {
  const { assetUrls } = useSession();
  const [sourceLabel, setSourceLabel] = useState('');
  const [sourceBuffer, setSourceBuffer] = useState<AudioBuffer | null>(null);
  const [markers, setMarkers] = useState<number[]>([]);
  const [padTargets, setPadTargets] = useState<Record<number, string>>({});
  const [busySlice, setBusySlice] = useState<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const waveformRef = useRef<HTMLDivElement>(null);
  /** Un clic qui suit un vrai déplacement de marqueur ne doit pas en plus être traité comme un clic sur la forme d'onde. */
  const suppressClickRef = useRef(false);

  const peaks = useMemo(() => (sourceBuffer ? computePeaks(sourceBuffer, 240) : []), [sourceBuffer]);
  const slices = sourceBuffer ? slicesFromMarkers(markers, sourceBuffer.duration) : [];

  const loadBuffer = async (bytes: ArrayBuffer, label: string) => {
    try {
      const buffer = await engineRef.current!.decode(bytes);
      setSourceBuffer(buffer);
      setSourceLabel(label);
      setMarkers([]);
      setPadTargets({});
    } catch (error) {
      notifyError(error, 'Slicer');
    }
  };

  const loadExistingAsset = async (assetId: string) => {
    const asset = assets.find((a) => a.id === assetId);
    if (!asset) return;
    try {
      const bytes = await (await fetch(assetUrls.resolve(asset))).arrayBuffer();
      await loadBuffer(bytes, asset.name);
    } catch (error) {
      notifyError(error, 'Slicer');
    }
  };

  const importNewFile = async (file: File) => {
    try {
      const bytes = await file.arrayBuffer();
      await loadBuffer(bytes, file.name.replace(/\.[^.]+$/, ''));
    } catch (error) {
      notifyError(error, 'Slicer');
    }
  };

  /** Clic sur la forme d'onde : ajoute un point de coupe, ou retire le plus proche si on reclique dessus. */
  const onWaveformClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (!sourceBuffer) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    const time = ratio * sourceBuffer.duration;
    const epsilon = Math.max(0.01, (8 / rect.width) * sourceBuffer.duration);
    setMarkers((list) => toggleSliceMarker(list, time, epsilon));
  };

  /** Glisser un point de coupe existant pour ajuster la section, sans franchir ses voisins. */
  const dragMarker = (e: ReactPointerEvent<HTMLSpanElement>, index: number) => {
    e.stopPropagation();
    if (!sourceBuffer) return;
    const rect = waveformRef.current!.getBoundingClientRect();
    startDrag(
      e,
      (_dx, _dy, ev) => {
        const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
        setMarkers((list) => moveSliceMarker(list, index, ratio * sourceBuffer.duration, sourceBuffer.duration));
      },
      (moved) => {
        if (moved) suppressClickRef.current = true;
      },
    );
  };

  const previewSlice = (slice: SliceRange) => {
    if (!sourceBuffer) return;
    try {
      engineRef.current!.previewRange(sourceBuffer, slice.start, slice.end);
    } catch (error) {
      notifyError(error, 'Slicer');
    }
  };

  /** Découpe réellement la section (copie des échantillons) puis l'importe comme nouvel asset du projet. */
  const extractAndImport = async (slice: SliceRange): Promise<Asset> => {
    const engine = engineRef.current!;
    const extracted = extractSlice(engine.context, sourceBuffer!, slice.start, slice.end);
    const wav = audioBufferToWav(extracted);
    const file = new File([wav], `${sourceLabel || 'Section'} — section ${slice.index + 1}.wav`, { type: 'audio/wav' });
    return onImportAsset(file);
  };

  const sendSliceToTimeline = async (slice: SliceRange) => {
    setBusySlice(slice.index);
    try {
      const asset = await extractAndImport(slice);
      onSendToTimeline(asset);
    } catch (error) {
      notifyError(error, 'Slicer');
    } finally {
      setBusySlice(null);
    }
  };

  const sendSliceToPad = async (slice: SliceRange) => {
    const padId = padTargets[slice.index];
    if (!padId) return;
    setBusySlice(slice.index);
    try {
      const asset = await extractAndImport(slice);
      await onAssignToPad(padId, asset);
      notify(`« ${asset.name} » assigné au pad`, 'success');
    } catch (error) {
      notifyError(error, 'Slicer');
    } finally {
      setBusySlice(null);
    }
  };

  return (
    <div className="slicer">
      <div className="slicer__source">
        <select value="" onChange={(e) => e.target.value && void loadExistingAsset(e.target.value)} disabled={assets.length === 0}>
          <option value="">{assets.length === 0 ? 'Aucun son importé dans le projet' : 'Choisir un son du projet…'}</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => fileInput.current?.click()}>
          📂 Importer un fichier audio
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void importNewFile(file);
            e.target.value = '';
          }}
        />
        {sourceBuffer && (
          <span className="muted">
            {sourceLabel} · {formatTime(sourceBuffer.duration * 1000)}
          </span>
        )}
      </div>

      {sourceBuffer ? (
        <>
          <div className="slicer__tools">
            <span className="muted">Diviser en parts égales :</span>
            {[2, 4, 8, 16].map((n) => (
              <button key={n} type="button" onClick={() => setMarkers(equalSliceMarkers(sourceBuffer.duration, n))}>
                {n}
              </button>
            ))}
            <button type="button" onClick={() => setMarkers([])} disabled={markers.length === 0}>
              🗑 Effacer les coupes
            </button>
          </div>

          <div
            ref={waveformRef}
            className="slicer__waveform"
            onClick={onWaveformClick}
            title="Cliquez pour ajouter un point de coupe ; recliquez près d'un point pour le retirer ; glissez un point pour l'ajuster"
          >
            <svg viewBox={`0 0 ${peaks.length} 100`} preserveAspectRatio="none">
              {peaks.map((p, i) => {
                const h = Math.max(1.5, p * 100);
                return <rect key={i} x={i} y={(100 - h) / 2} width={0.9} height={h} />;
              })}
            </svg>
            {markers.map((m, i) => (
              <span
                key={m}
                className="slicer__marker"
                style={{ left: `${(m / sourceBuffer.duration) * 100}%` }}
                onPointerDown={(e) => dragMarker(e, i)}
                title="Glisser pour ajuster ce point de coupe"
              />
            ))}
          </div>

          <div className="slicer__slices">
            {slices.map((slice) => (
              <div key={slice.index} className="slicer__slice-row">
                <span className="slicer__slice-name">Section {slice.index + 1}</span>
                <span className="muted">
                  {formatTime(slice.start * 1000)} – {formatTime(slice.end * 1000)} ({formatTime((slice.end - slice.start) * 1000)})
                </span>
                <button type="button" className="icon-button" onClick={() => previewSlice(slice)} title="Écouter cette section">
                  ▶
                </button>
                <button type="button" disabled={busySlice === slice.index} onClick={() => void sendSliceToTimeline(slice)}>
                  ⇩ Timeline
                </button>
                <select value={padTargets[slice.index] ?? ''} onChange={(e) => setPadTargets((m) => ({ ...m, [slice.index]: e.target.value }))}>
                  <option value="">Pad…</option>
                  {pads.map((pad, i) => (
                    <option key={pad.id} value={pad.id}>
                      {i + 1}. {pad.name}
                    </option>
                  ))}
                </select>
                <button type="button" disabled={!padTargets[slice.index] || busySlice === slice.index} onClick={() => void sendSliceToPad(slice)}>
                  🎛 Assigner
                </button>
              </div>
            ))}
          </div>
          <p className="hint">
            Cliquez sur la forme d'onde pour ajouter un point de coupe (recliquez près d'un point pour le retirer), ou partez de sections égales avec « Diviser en… ». Chaque
            section peut être écoutée, envoyée sur la timeline ou assignée à un pad.
          </p>
        </>
      ) : (
        <p className="hint">Choisissez un son déjà importé dans le projet, ou importez-en un nouveau, pour commencer à le découper en sections.</p>
      )}
    </div>
  );
}
