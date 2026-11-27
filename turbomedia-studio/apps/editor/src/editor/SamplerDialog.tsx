import { useEffect, useRef, useState } from 'react';
import { addAsset } from '@turbomedia/core';
import { Dialog } from '../components/Dialog';
import { NumberField } from '../components/fields';
import { notify, notifyError } from '../components/notify';
import { importFiles } from '../services/assetImport';
import { SamplerEngine } from '../services/sampler/engine';
import { clearPattern, createDefaultPads, PAD_COUNT, STEP_COUNT, toggleStep, type Pad, type PadSource } from '../services/sampler/pads';
import { renderPattern } from '../services/sampler/render';
import { SYNTH_IDS, SYNTH_LABELS, type SynthId } from '../services/sampler/synths';
import { audioBufferToWav } from '../services/sampler/wav';
import { useEditor, useSession } from '../state/context';

const BARS_OPTIONS = [1, 2, 4, 8];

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
 * Sampleur à 16 pads : séquenceur pas-à-pas (16 pas), instruments synthétiques de base ou
 * échantillons déjà importés dans le projet. Le motif vit dans ce dialogue (pas dans le projet) ;
 * « Insérer dans la timeline » le rend en un fichier audio réel, ajouté comme n'importe quel autre
 * asset — compatible avec le mixeur, les effets, le découpage, etc.
 */
export function SamplerDialog({ onClose }: { onClose: () => void }) {
  const { store, files, assetUrls, actions } = useSession();
  const assets = useEditor((s) => s.project.assets.filter((a) => a.type === 'audio'));
  const [pads, setPads] = useState<Pad[]>(createDefaultPads);
  const [bpm, setBpm] = useState(120);
  const [bars, setBars] = useState(1);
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
    } else {
      engine.start();
      setPlaying(true);
    }
  };

  const setPadSource = async (padId: string, source: PadSource | null) => {
    setPads((list) => list.map((p) => (p.id === padId ? { ...p, source } : p)));
    if (source?.kind !== 'sample') return;
    const asset = assets.find((a) => a.id === source.assetId);
    if (!asset) return;
    try {
      await engineRef.current!.loadSample(asset.id, assetUrls.resolve(asset));
    } catch (error) {
      notifyError(error, 'Échantillon');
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
      const rendered = await renderPattern(pads, bpm, bars, engine.getSampleBuffers());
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
      <div className="sampler__transport">
        <button type="button" className="primary" onClick={togglePlay}>
          {playing ? '⏹ Stop' : '▶ Jouer'}
        </button>
        <label className="inline-field">
          BPM
          <NumberField value={bpm} precision={0} min={40} max={240} onCommit={setBpm} />
        </label>
        <label className="inline-field">
          Mesures à rendre
          <select value={bars} onChange={(e) => setBars(Number(e.target.value))}>
            {BARS_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={() => setPads((list) => clearPattern(list))} disabled={busy}>
          🗑 Vider le motif
        </button>
        <div className="spacer" />
        <button type="button" className="primary" onClick={() => void insertToTimeline()} disabled={busy}>
          {busy ? 'Rendu…' : '⇩ Insérer dans la timeline'}
        </button>
      </div>

      <div className="sampler__grid">
        {pads.map((pad) => (
          <div key={pad.id} className="sampler__row">
            <button type="button" className="icon-button" onClick={() => engineRef.current!.preview(pad)} disabled={!pad.source} title="Écouter ce pad">
              ▶
            </button>
            <select className="sampler__source" value={sourceKey(pad.source)} onChange={(e) => void setPadSource(pad.id, parseSourceKey(e.target.value))}>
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
              onChange={(e) => {
                const volume = Number(e.target.value);
                setPads((list) => list.map((p) => (p.id === pad.id ? { ...p, volume } : p)));
              }}
            />
            <div className="sampler__steps">
              {Array.from({ length: STEP_COUNT }, (_, step) => (
                <button
                  key={step}
                  type="button"
                  className={`sampler__step${pad.steps[step] ? ' sampler__step--on' : ''}${playing && step === currentStep ? ' sampler__step--playing' : ''}${step % 4 === 0 ? ' sampler__step--beat' : ''}`}
                  onClick={() => setPads((list) => list.map((p) => (p.id === pad.id ? toggleStep(p, step) : p)))}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <p className="hint">
        {PAD_COUNT} pads × {STEP_COUNT} pas. Le motif n'est pas enregistré avec le projet — utilisez « Insérer dans la timeline » pour le conserver comme piste audio normale.
      </p>
    </Dialog>
  );
}
