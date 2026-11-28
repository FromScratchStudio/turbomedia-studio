import { BORDER_STYLES, defaultBorder, MASK_MODES, SHAPE_KINDS, type Border, type BorderStyle, type Mask, type MaskMode, type Shape, type ShapeKind } from '@turbomedia/core';
import { ColorField, Field, NumberField, Section } from '../components/fields';

const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Rectangle',
  square: 'Carré',
  circle: 'Cercle',
  ellipse: 'Ellipse',
  triangle: 'Triangle',
  diamond: 'Losange',
  polygon: 'Polygone',
  custom: 'Polygone personnalisé (tracé)',
};
/** `custom` n'est proposé que pour le masque — le recadrage n'a pas (encore) d'outil de tracé point par point. */
const CROP_SHAPE_KINDS = SHAPE_KINDS.filter((k) => k !== 'custom');

const BORDER_STYLE_LABELS: Record<BorderStyle, string> = { solid: 'Plein', dashed: 'Tirets', dotted: 'Pointillés' };

const MASK_MODE_LABELS: Record<MaskMode, string> = {
  reveal: 'Classique (révèle l’intérieur)',
  subtract: 'Soustraction (découpe l’intérieur)',
};

interface ShapeKindLike {
  kind: ShapeKind;
  corner: number;
  sides: number;
  rotation: number;
}

/**
 * Identité de la forme (kind + arrondi/côtés/rotation propres à certains `kind`) — partagée par le
 * recadrage et le masque. Leur géométrie de position diffère en revanche : statique (`x0`/`y0`/`x1`/`y1`
 * ci-dessous) pour le recadrage, animable (table « Animation » de l'inspecteur) pour le masque.
 */
function ShapeKindFields<T extends ShapeKindLike>({
  value,
  onChange,
  kinds = CROP_SHAPE_KINDS,
}: {
  value: T;
  onChange: (fn: (v: T) => T) => void;
  kinds?: readonly ShapeKind[];
}) {
  const roundShaped = value.kind === 'rect' || value.kind === 'square';
  const rotatable = value.kind === 'triangle' || value.kind === 'diamond' || value.kind === 'polygon';
  return (
    <>
      <Field label="Forme">
        <select value={value.kind} onChange={(e) => onChange((v) => ({ ...v, kind: e.target.value as ShapeKind }))}>
          {kinds.map((k) => (
            <option key={k} value={k}>
              {SHAPE_LABELS[k]}
            </option>
          ))}
        </select>
      </Field>
      {roundShaped && (
        <Field label="Arrondi des coins">
          <NumberField value={value.corner} precision={0} min={0} max={50} suffix="%" onCommit={(corner) => onChange((v) => ({ ...v, corner }))} />
        </Field>
      )}
      {value.kind === 'polygon' && (
        <Field label="Nombre de côtés">
          <NumberField value={value.sides} precision={0} min={3} max={12} onCommit={(sides) => onChange((v) => ({ ...v, sides: Math.round(sides) }))} />
        </Field>
      )}
      {rotatable && (
        <Field label="Rotation de la forme">
          <NumberField value={value.rotation} precision={0} suffix="°" onCommit={(rotation) => onChange((v) => ({ ...v, rotation }))} />
        </Field>
      )}
    </>
  );
}

/** Recadrage complet (position statique incluse) : forme + boîte englobante (%). */
function ShapeEditor({ shape, onChange }: { shape: Shape; onChange: (fn: (s: Shape) => Shape) => void }) {
  return (
    <>
      <ShapeKindFields value={shape} onChange={onChange} />
      <div className="field-row">
        <Field label="Gauche">
          <NumberField value={shape.x0} precision={0} min={0} max={99} suffix="%" onCommit={(x0) => onChange((s) => ({ ...s, x0: Math.min(x0, s.x1 - 1) }))} />
        </Field>
        <Field label="Haut">
          <NumberField value={shape.y0} precision={0} min={0} max={99} suffix="%" onCommit={(y0) => onChange((s) => ({ ...s, y0: Math.min(y0, s.y1 - 1) }))} />
        </Field>
      </div>
      <div className="field-row">
        <Field label="Droite">
          <NumberField value={shape.x1} precision={0} min={1} max={100} suffix="%" onCommit={(x1) => onChange((s) => ({ ...s, x1: Math.max(x1, s.x0 + 1) }))} />
        </Field>
        <Field label="Bas">
          <NumberField value={shape.y1} precision={0} min={1} max={100} suffix="%" onCommit={(y1) => onChange((s) => ({ ...s, y1: Math.max(y1, s.y0 + 1) }))} />
        </Field>
      </div>
      <p className="hint">Ou activez l’outil « ⬚ Recadrage (tracé) » dans la barre d’outils de la scène pour dessiner la boîte à la souris ou au doigt.</p>
    </>
  );
}

export function CropSection({
  crop,
  onChange,
  onClear,
}: {
  crop: Shape | undefined;
  onChange: (fn: (s: Shape) => Shape) => void;
  onClear: () => void;
}) {
  return (
    <Section title="Recadrage">
      {crop ? (
        <>
          <ShapeEditor shape={crop} onChange={onChange} />
          <button type="button" onClick={onClear}>
            Retirer le recadrage
          </button>
        </>
      ) : (
        <>
          <p className="hint">Découpe le calque à une forme (rectangle, cercle, triangle, polygone…).</p>
          <button type="button" onClick={() => onChange((s) => s)}>
            ＋ Ajouter un recadrage
          </button>
        </>
      )}
    </Section>
  );
}

/** Champs épaisseur/style/couleur d'une bordure — partagés par celle du calque (recadrage) et celle du masque. */
function BorderFields({ border, onChange }: { border: Border; onChange: (fn: (b: Border) => Border) => void }) {
  return (
    <>
      <div className="field-row">
        <Field label="Épaisseur">
          <NumberField value={border.width} precision={0} min={0} max={200} suffix="px" onCommit={(width) => onChange((b) => ({ ...b, width }))} />
        </Field>
        <Field label="Style">
          <select value={border.style} onChange={(e) => onChange((b) => ({ ...b, style: e.target.value as BorderStyle }))}>
            {BORDER_STYLES.map((s) => (
              <option key={s} value={s}>
                {BORDER_STYLE_LABELS[s]}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label="Couleur">
        <ColorField value={border.color} onCommit={(color) => onChange((b) => ({ ...b, color }))} />
      </Field>
    </>
  );
}

export function BorderSection({
  border,
  onChange,
  onClear,
}: {
  border: Border | undefined;
  onChange: (fn: (b: Border) => Border) => void;
  onClear: () => void;
}) {
  return (
    <Section title="Bordure">
      {border ? (
        <>
          <BorderFields border={border} onChange={onChange} />
          <p className="hint">Suit la forme de recadrage si elle est définie, sinon le cadre complet du calque.</p>
          <button type="button" onClick={onClear}>
            Retirer la bordure
          </button>
        </>
      ) : (
        <button type="button" onClick={() => onChange((b) => b)}>
          ＋ Ajouter une bordure
        </button>
      )}
    </Section>
  );
}

export function MaskSection({
  mask,
  onChange,
  onClear,
}: {
  mask: Mask | undefined;
  onChange: (fn: (m: Mask) => Mask) => void;
  onClear: () => void;
}) {
  return (
    <Section title="Masque">
      {mask ? (
        <>
          <Field label="Mode">
            <select value={mask.mode} onChange={(e) => onChange((m) => ({ ...m, mode: e.target.value as MaskMode }))}>
              {MASK_MODES.map((mo) => (
                <option key={mo} value={mo}>
                  {MASK_MODE_LABELS[mo]}
                </option>
              ))}
            </select>
          </Field>
          <ShapeKindFields value={mask} onChange={onChange} kinds={SHAPE_KINDS} />
          {mask.kind === 'custom' ? (
            <p className="hint">
              {mask.points ? `Polygone tracé (${mask.points.length} sommets).` : 'Aucun polygone tracé encore.'} Utilisez l’outil « 🎭 Masque (tracé) » de la barre
              d’outils de la scène : cliquez chaque sommet, puis double-cliquez (ou Entrée) pour terminer. Seule la position/taille d’ensemble (section «
              Animation » ci-dessus) est animable — pas les sommets un par un.
            </p>
          ) : (
            <p className="hint">
              Position et adoucissement du contour (« Masque — … ») se règlent et s’animent (images clés, transitions) dans la section « Animation »
              ci-dessus — ou en dessinant la boîte à la souris/au doigt avec l’outil « 🎭 Masque (tracé) » de la barre d’outils de la scène.
            </p>
          )}

          <h5 className="inspector__subheading">Bordure du masque</h5>
          {mask.border ? (
            <>
              <BorderFields border={mask.border} onChange={(fn) => onChange((m) => ({ ...m, border: fn(m.border!) }))} />
              <p className="hint">Trace le contour du masque lui-même — indépendante de la bordure du calque/recadrage ci-dessus.</p>
              <button
                type="button"
                onClick={() =>
                  onChange((m) => {
                    const { border, ...rest } = m;
                    return rest;
                  })
                }
              >
                Retirer la bordure du masque
              </button>
            </>
          ) : (
            <button type="button" onClick={() => onChange((m) => ({ ...m, border: defaultBorder() }))}>
              ＋ Ajouter une bordure au masque
            </button>
          )}

          <button type="button" onClick={onClear}>
            Retirer le masque
          </button>
        </>
      ) : (
        <>
          <p className="hint">Masque par forme : « classique » ne révèle que l’intérieur, « soustraction » découpe l’intérieur (effet pochoir inversé).</p>
          <button type="button" onClick={() => onChange((m) => m)}>
            ＋ Ajouter un masque
          </button>
        </>
      )}
    </Section>
  );
}
