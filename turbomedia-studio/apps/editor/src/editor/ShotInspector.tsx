import { useState } from 'react';
import {
  isLayerInShot,
  linkElementsInShot,
  linkTargetToOverlappingShots,
  setShotLink,
  shotLabel,
  shotRanges,
  SHOT_ANGLE_LABELS,
  SHOT_FRAMING_LABELS,
  SHOT_MOVEMENT_LABELS,
  SHOT_SETTING_LABELS,
  SHOT_STATUS_LABELS,
  SHOT_TEXT_FIELD_LABELS,
  SHOT_TIME_OF_DAY_LABELS,
  unlinkAllFromShot,
  updateShot,
  type Group,
  type Layer,
  type Sequence,
  type ShotLinkTarget,
  type ShotPatch,
  type ShotRange,
  type ShotTextField,
} from '@turbomedia/core';
import { Field, Section, TextField } from '../components/fields';
import { ASSET_ICONS, formatTime } from '../components/format';
import { selectSequence, useEditor, useSession } from '../state/context';

/** Liste déroulante d'une valeur facultative de la fiche : « — » = non renseigné. */
function ChoiceField<K extends string>({ label, value, labels, onChange }: { label: string; value: K | undefined; labels: Record<K, string>; onChange: (value: K | undefined) => void }) {
  return (
    <Field label={label}>
      <select value={value ?? ''} onChange={(e) => onChange((e.target.value || undefined) as K | undefined)}>
        <option value="">—</option>
        {(Object.keys(labels) as K[]).map((key) => (
          <option key={key} value={key}>
            {labels[key]}
          </option>
        ))}
      </select>
    </Field>
  );
}

const FRAMING_OPTIONS = Object.fromEntries(Object.entries(SHOT_FRAMING_LABELS).map(([k, v]) => [k, `${v.short} — ${v.label}`])) as Record<keyof typeof SHOT_FRAMING_LABELS, string>;
const STATUS_OPTIONS = Object.fromEntries(Object.entries(SHOT_STATUS_LABELS).map(([k, v]) => [k, v.label])) as Record<keyof typeof SHOT_STATUS_LABELS, string>;
const DEFAULT_SWATCH = '#808080';

/**
 * Plan du découpage : titre et description, fiche de mise en scène (intention, cadrage, décor,
 * personnages, palette, son), éléments de la timeline qui lui sont liés, bornes temporelles en lecture
 * seule (on les change en coupant/glissant les coupes dans la timeline, ce qui garde le découpage
 * contigu), navigation d'un plan à l'autre et actions de découpe.
 */
export function ShotInspector({ shotId }: { shotId: string }) {
  const { actions, clock, store } = useSession();
  const sequence = useEditor(selectSequence);
  const sequences = useEditor((s) => s.project.sequences);
  const ranges = shotRanges(sequence);
  const range = ranges.find((r) => r.shot.id === shotId);
  if (!range) return null;
  const { shot } = range;
  const previous = ranges[range.index - 1];
  const next = ranges[range.index + 1];
  const update = (patch: ShotPatch) => actions.updateSequence((s) => updateShot(s, shotId, patch));
  const goTo = (target: ShotRange) => {
    store.selectShot(target.shot.id);
    clock.seek(target.start);
  };
  const textField = (field: ShotTextField, multiline = false) => (
    <Field label={SHOT_TEXT_FIELD_LABELS[field].label}>
      <TextField value={shot[field] ?? ''} multiline={multiline} placeholder={SHOT_TEXT_FIELD_LABELS[field].placeholder} onCommit={(value) => update({ [field]: value })} />
    </Field>
  );
  // Suggestions : personnages déjà nommés dans les plans de tout le projet (orthographe cohérente d'un plan à l'autre).
  const knownCharacters = [...new Set(sequences.flatMap((s) => s.shots.flatMap((sh) => sh.characters ?? [])))].filter((c) => !shot.characters?.includes(c));
  const palette = shot.palette ?? [];

  return (
    <>
      <header className="panel__header">
        <h3>
          🎬 Plan {range.index + 1} / {ranges.length}
        </h3>
        <div className="panel__header-actions">
          <button type="button" className="icon-button" disabled={!previous} onClick={() => previous && goTo(previous)} title="Plan précédent">
            ◀
          </button>
          <button type="button" className="icon-button" disabled={!next} onClick={() => next && goTo(next)} title="Plan suivant">
            ▶
          </button>
          <button type="button" className="icon-button" onClick={() => actions.deleteSelection()} title="Supprimer ce plan (fusionné avec son voisin, texte et liens conservés — Suppr)">
            🗑
          </button>
        </div>
      </header>

      <Section title="Description">
        <Field label="Titre">
          <TextField value={shot.title} placeholder={`Plan ${range.index + 1}`} onCommit={(title) => update({ title: title.trim() })} />
        </Field>
        <Field label="Description du plan / de la scène">
          <TextField value={shot.text} multiline placeholder="Action, déroulé, détails de mise en scène…" onCommit={(text) => update({ text })} />
        </Field>
        <ChoiceField label="Statut" value={shot.status} labels={STATUS_OPTIONS} onChange={(status) => update({ status })} />
        <p className="hint">Repère d’édition calé sur la timeline : jamais affiché par le lecteur ni exporté à l’écran.</p>
      </Section>

      <Section title="Intention">
        {textField('goal', true)}
        <div className="field-row">
          {textField('mood')}
          {textField('tone')}
        </div>
      </Section>

      <Section title="Mise en scène">
        <div className="field-row">
          <ChoiceField label="Valeur de plan" value={shot.framing} labels={FRAMING_OPTIONS} onChange={(framing) => update({ framing })} />
          <ChoiceField label="Angle" value={shot.angle} labels={SHOT_ANGLE_LABELS} onChange={(angle) => update({ angle })} />
        </div>
        <ChoiceField label="Mouvement de caméra" value={shot.movement} labels={SHOT_MOVEMENT_LABELS} onChange={(movement) => update({ movement })} />
        <div className="field-row">
          <ChoiceField label="Int. / ext." value={shot.setting} labels={SHOT_SETTING_LABELS} onChange={(setting) => update({ setting })} />
          <ChoiceField label="Moment" value={shot.timeOfDay} labels={SHOT_TIME_OF_DAY_LABELS} onChange={(timeOfDay) => update({ timeOfDay })} />
        </div>
        {textField('location')}
      </Section>

      <Section title="Personnages">
        <TagList values={shot.characters ?? []} suggestions={knownCharacters} placeholder="Ajouter un personnage (Entrée)…" onChange={(characters) => update({ characters })} />
      </Section>

      <Section title="Couleurs">
        <div className="shot-palette">
          {palette.map((color, i) => (
            <span key={`${color}-${i}`} className="shot-palette__swatch">
              <input
                type="color"
                value={color}
                title={color}
                onChange={(e) => update({ palette: palette.map((c, j) => (j === i ? e.target.value : c)) })}
              />
              <button type="button" className="shot-palette__remove" onClick={() => update({ palette: palette.filter((_, j) => j !== i) })} title="Retirer cette couleur">
                ✕
              </button>
            </span>
          ))}
          <button type="button" onClick={() => update({ palette: [...palette, palette.includes(DEFAULT_SWATCH) ? randomSwatch() : DEFAULT_SWATCH] })} title="Ajouter une couleur à la palette du plan">
            ＋ Couleur
          </button>
        </div>
        <p className="hint">Palette dominante / d’étalonnage du plan, rappelée sous le plan dans la piste « Découpage ».</p>
      </Section>

      <Section title="Son & dialogues">
        {textField('dialogue', true)}
        {textField('sound')}
      </Section>

      <ShotLinkedElements sequence={sequence} range={range} />

      <Section title="Durée">
        <p className="hint">
          {formatTime(range.start)} → {formatTime(range.end)} ({formatTime(range.end - range.start)})
        </p>
        <div className="button-row">
          <button type="button" onClick={() => clock.seek(range.start)} title="Placer la tête de lecture au début du plan">
            ⇤ Début du plan
          </button>
          <button type="button" onClick={() => actions.splitShotAtPlayhead()} title="Couper le plan à la tête de lecture (K)">
            ✂ Couper ici
          </button>
        </div>
        <p className="hint">Glissez la bordure gauche d’un plan dans la piste « Découpage » pour déplacer la coupe ; l’outil 🪒 Lame coupe aussi sur cette piste.</p>
      </Section>
    </>
  );
}

function randomSwatch(): string {
  return `#${Math.floor(Math.random() * 0xffffff)
    .toString(16)
    .padStart(6, '0')}`;
}

/** Liste d'étiquettes éditable : puces retirables + champ d'ajout (Entrée ou virgule), avec suggestions. */
function TagList({ values, suggestions, placeholder, onChange }: { values: string[]; suggestions: string[]; placeholder: string; onChange: (values: string[]) => void }) {
  const [draft, setDraft] = useState('');
  const listId = 'shot-tag-suggestions';
  const commit = () => {
    const added = draft.split(',').map((v) => v.trim()).filter(Boolean);
    if (added.length > 0) onChange([...values, ...added]);
    setDraft('');
  };
  return (
    <div className="tag-list">
      {values.map((value) => (
        <span key={value} className="tag">
          {value}
          <button type="button" onClick={() => onChange(values.filter((v) => v !== value))} title={`Retirer « ${value} »`}>
            ✕
          </button>
        </span>
      ))}
      <input
        type="text"
        list={listId}
        value={draft}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            commit();
          }
        }}
      />
      <datalist id={listId}>
        {suggestions.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>
    </div>
  );
}

/** Lignes de la timeline (groupes entiers et calques hors groupe), dans l'ordre d'affichage : premier plan en tête. */
function timelineEntries(sequence: Sequence): ({ kind: 'group'; group: Group; members: Layer[] } | { kind: 'layer'; layer: Layer })[] {
  const entries: ({ kind: 'group'; group: Group; members: Layer[] } | { kind: 'layer'; layer: Layer })[] = [];
  const seen = new Set<string>();
  for (const layer of [...sequence.layers].reverse()) {
    const group = layer.groupId ? sequence.groups.find((g) => g.id === layer.groupId) : undefined;
    if (!group) entries.push({ kind: 'layer', layer });
    else if (!seen.has(group.id)) {
      seen.add(group.id);
      entries.push({ kind: 'group', group, members: [...sequence.layers].reverse().filter((l) => l.groupId === group.id) });
    }
  }
  return entries;
}

const overlapsRange = (start: number, end: number, range: ShotRange) => start < range.end && range.start < end;

/**
 * Éléments de la timeline liés au plan : une case par groupe (lié en bloc) et par calque ; un calque
 * dont le groupe est lié apparaît coché d'office (« via le groupe »). Les éléments présents pendant le
 * plan sont signalés (●) pour repérer d'un coup d'œil ce qu'il reste à lier.
 */
function ShotLinkedElements({ sequence, range }: { sequence: Sequence; range: ShotRange }) {
  const { actions, store } = useSession();
  const shotId = range.shot.id;
  const toggle = (target: ShotLinkTarget, linked: boolean) => actions.updateSequence((s) => setShotLink(s, target, shotId, linked));
  const entries = timelineEntries(sequence);
  const linkedCount = sequence.layers.filter((l) => isLayerInShot(sequence, l, shotId)).length;

  const layerRow = (layer: Layer, viaGroup: boolean) => {
    const direct = !!layer.shotIds?.includes(shotId);
    return (
      <li key={layer.id} className={viaGroup ? 'shot-links__member' : undefined}>
        <input
          type="checkbox"
          checked={direct || viaGroup}
          disabled={viaGroup && !direct}
          onChange={(e) => toggle({ kind: 'layer', id: layer.id }, e.target.checked)}
          title={viaGroup && !direct ? 'Lié via son groupe' : 'Lier ce calque au plan'}
        />
        <button type="button" className="shot-links__name" onClick={() => store.selectLayer(layer.id)} title="Sélectionner ce calque">
          {ASSET_ICONS[layer.kind]} {layer.name}
        </button>
        {overlapsRange(layer.start, layer.end, range) && <span className="shot-links__present" title="Présent pendant ce plan">●</span>}
      </li>
    );
  };

  return (
    <Section title={`Éléments liés${linkedCount ? ` (${linkedCount} calque${linkedCount > 1 ? 's' : ''})` : ''}`}>
      {entries.length === 0 ? (
        <p className="hint">La séquence n’a pas encore de calque à lier.</p>
      ) : (
        <ul className="shot-links">
          {entries.map((entry) => {
            if (entry.kind === 'layer') return layerRow(entry.layer, false);
            const { group, members } = entry;
            const linked = !!group.shotIds?.includes(shotId);
            const start = Math.min(...members.map((l) => l.start));
            const end = Math.max(...members.map((l) => l.end));
            return (
              <li key={group.id} className="shot-links__group">
                <div className="shot-links__row">
                  <input type="checkbox" checked={linked} onChange={(e) => toggle({ kind: 'group', id: group.id }, e.target.checked)} title="Lier le groupe entier au plan" />
                  <button type="button" className="shot-links__name" onClick={() => store.selectGroup(group.id)} title="Sélectionner ce groupe">
                    <span className="tl-group__swatch" style={{ background: group.color }} /> {group.name}
                  </button>
                  {overlapsRange(start, end, range) && <span className="shot-links__present" title="Présent pendant ce plan">●</span>}
                </div>
                <ul className="shot-links">{members.map((l) => layerRow(l, linked))}</ul>
              </li>
            );
          })}
        </ul>
      )}
      <div className="button-row">
        <button type="button" onClick={() => actions.updateSequence((s) => linkElementsInShot(s, shotId))} title="Lier tous les groupes et calques présents (●) pendant la durée du plan">
          🔗 Lier les éléments présents
        </button>
        <button type="button" disabled={linkedCount === 0} onClick={() => actions.updateSequence((s) => unlinkAllFromShot(s, shotId))} title="Retirer tous les liens vers ce plan">
          ⛓‍💥 Tout délier
        </button>
      </div>
      <p className="hint">Astuce : glissez un calque ou un groupe (par son nom) depuis la timeline jusqu’à un plan de la piste « Découpage » pour l’y lier.</p>
    </Section>
  );
}

/**
 * Section « Découpage » d'un calque ou d'un groupe : à quels plans il appartient (cases à cocher), un
 * calque de groupe montrant en plus les plans hérités de son groupe. Absente sans découpage.
 */
export function ShotLinksSection({ target }: { target: ShotLinkTarget }) {
  const { actions, clock, store } = useSession();
  const sequence = useEditor(selectSequence);
  const ranges = shotRanges(sequence);
  if (ranges.length === 0) return null;
  const layer = target.kind === 'layer' ? sequence.layers.find((l) => l.id === target.id) : undefined;
  const group = target.kind === 'group' ? sequence.groups.find((g) => g.id === target.id) : sequence.groups.find((g) => g.id === layer?.groupId);
  const own = (target.kind === 'layer' ? layer?.shotIds : group?.shotIds) ?? [];
  const inherited = target.kind === 'layer' ? (group?.shotIds ?? []) : [];
  const span =
    target.kind === 'layer'
      ? layer
      : (() => {
          const members = sequence.layers.filter((l) => l.groupId === target.id);
          return members.length ? { start: Math.min(...members.map((l) => l.start)), end: Math.max(...members.map((l) => l.end)) } : undefined;
        })();

  return (
    <Section title="Découpage">
      <ul className="shot-links">
        {ranges.map((range) => {
          const direct = own.includes(range.shot.id);
          const viaGroup = inherited.includes(range.shot.id);
          const framing = range.shot.framing ? SHOT_FRAMING_LABELS[range.shot.framing].short : '';
          return (
            <li key={range.shot.id}>
              <input
                type="checkbox"
                checked={direct || viaGroup}
                disabled={viaGroup && !direct}
                onChange={(e) => actions.updateSequence((s) => setShotLink(s, target, range.shot.id, e.target.checked))}
                title={viaGroup && !direct ? 'Lié via le groupe' : 'Lier à ce plan'}
              />
              <button
                type="button"
                className="shot-links__name"
                onClick={() => {
                  store.selectShot(range.shot.id);
                  clock.seek(range.start);
                }}
                title={`${formatTime(range.start)} → ${formatTime(range.end)} — ouvrir ce plan`}
              >
                🎬 {range.index + 1}. {shotLabel(range)}
                {framing && <span className="muted"> · {framing}</span>}
                {viaGroup && !direct && <span className="muted"> (via le groupe)</span>}
              </button>
              {span && overlapsRange(span.start, span.end, range) && (
                <span className="shot-links__present" title="Traverse ce plan dans le temps">
                  ●
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <div className="button-row">
        <button type="button" onClick={() => actions.updateSequence((s) => linkTargetToOverlappingShots(s, target))} title="Lier à tous les plans qu’il traverse (●)">
          🔗 Lier aux plans traversés
        </button>
      </div>
    </Section>
  );
}
