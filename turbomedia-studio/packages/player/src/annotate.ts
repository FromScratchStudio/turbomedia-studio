/**
 * Annotations du spectateur : tracer à main levée, surligner, encadrer, fléchir ou écrire par-dessus l'écran de
 * lecture, puis capturer l'image (scène + annotations) et l'enregistrer. Les annotations sont dessinées dans un
 * SVG posé sur la scène, en coordonnées de scène : elles restent calées quand le lecteur change de taille.
 */

import { toFrameLocal } from './orientation';

export type AnnotationTool = 'pen' | 'highlight' | 'rect' | 'arrow' | 'text';

export const ANNOTATION_TOOLS: readonly AnnotationTool[] = ['pen', 'highlight', 'rect', 'arrow', 'text'];

export const ANNOTATION_TOOL_LABELS: Record<AnnotationTool, { icon: string; label: string }> = {
  pen: { icon: '✎', label: 'Tracer' },
  highlight: { icon: '▬', label: 'Surligner' },
  rect: { icon: '▭', label: 'Encadrer' },
  arrow: { icon: '➜', label: 'Flèche' },
  text: { icon: 'T', label: 'Annoter (texte)' },
};

/** Couleurs proposées : lisibles sur fond clair comme sombre. */
export const ANNOTATION_COLORS: readonly string[] = ['#ff3b30', '#ffcc00', '#34c759', '#0a84ff', '#ffffff', '#111111'];

/** Tailles de trait proposées (multiplicateur de l'épaisseur de base, elle-même proportionnelle à la scène). */
export const ANNOTATION_SIZES: readonly { factor: number; label: string }[] = [
  { factor: 0.6, label: 'Fin' },
  { factor: 1, label: 'Moyen' },
  { factor: 1.8, label: 'Épais' },
];

export interface AnnotationPoint {
  x: number;
  y: number;
}

export interface Annotation {
  tool: AnnotationTool;
  color: string;
  /** Épaisseur du trait, en unités de scène (le texte en déduit sa taille). */
  width: number;
  /** Tracé (`pen`, `highlight`) ; début et fin (`rect`, `arrow`) ; position (`text`). */
  points: AnnotationPoint[];
  text?: string;
}

/** Épaisseur de base d'un trait pour une scène de cette largeur (≈ 5 unités pour 1920). */
export const baseStrokeWidth = (stageWidth: number): number => Math.max(1, stageWidth / 400);

const fmt = (n: number) => Math.round(n * 10) / 10;

/** Chemin lissé passant par les milieux des segments (courbes quadratiques) : rendu doux sans calcul lourd. */
export function freehandPath(points: readonly AnnotationPoint[]): string {
  if (points.length === 0) return '';
  const [first] = points;
  if (points.length === 1) return `M${fmt(first!.x)},${fmt(first!.y)} l0.01,0`; // un simple point reste visible (bout rond)
  let d = `M${fmt(first!.x)},${fmt(first!.y)}`;
  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i]!;
    const q = points[i + 1]!;
    d += ` Q${fmt(p.x)},${fmt(p.y)} ${fmt((p.x + q.x) / 2)},${fmt((p.y + q.y) / 2)}`;
  }
  const last = points[points.length - 1]!;
  return `${d} L${fmt(last.x)},${fmt(last.y)}`;
}

/** Rectangle normalisé (largeur/hauteur positives) entre deux coins. */
export function rectBetween(a: AnnotationPoint, b: AnnotationPoint): { x: number; y: number; width: number; height: number } {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) };
}

/** Flèche de `a` vers `b` : la ligne et la pointe (deux branches), taille de pointe proportionnelle au trait. */
export function arrowPath(a: AnnotationPoint, b: AnnotationPoint, width: number): string {
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const head = Math.max(10, width * 4);
  const spread = Math.PI / 7;
  const left = { x: b.x - head * Math.cos(angle - spread), y: b.y - head * Math.sin(angle - spread) };
  const right = { x: b.x - head * Math.cos(angle + spread), y: b.y - head * Math.sin(angle + spread) };
  return `M${fmt(a.x)},${fmt(a.y)} L${fmt(b.x)},${fmt(b.y)} M${fmt(left.x)},${fmt(left.y)} L${fmt(b.x)},${fmt(b.y)} L${fmt(right.x)},${fmt(right.y)}`;
}

/** Couleur de contour qui détache un texte de n'importe quel fond (clair sur foncé, foncé sur clair). */
const haloFor = (color: string) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  if (!hex) return '#000000';
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return 0.299 * r! + 0.587 * g! + 0.114 * b! > 150 ? '#000000' : '#ffffff';
};

export interface AnnotationShape {
  tag: 'path' | 'rect' | 'text';
  attrs: Record<string, string>;
  text?: string;
}

/** Élément SVG qui dessine une annotation (fonction pure : testable sans DOM). */
export function annotationShape(a: Annotation): AnnotationShape | null {
  const [p0, p1] = a.points;
  if (!p0) return null;
  const stroke = { fill: 'none', stroke: a.color, 'stroke-width': String(fmt(a.width)), 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  switch (a.tool) {
    case 'pen':
      return { tag: 'path', attrs: { ...stroke, d: freehandPath(a.points) } };
    case 'highlight':
      // Large et translucide, comme un surligneur ; bouts plats.
      return { tag: 'path', attrs: { ...stroke, d: freehandPath(a.points), 'stroke-width': String(fmt(a.width * 5)), 'stroke-linecap': 'butt', opacity: '0.38' } };
    case 'rect': {
      const r = rectBetween(p0, p1 ?? p0);
      return { tag: 'rect', attrs: { ...stroke, x: String(fmt(r.x)), y: String(fmt(r.y)), width: String(fmt(r.width)), height: String(fmt(r.height)), rx: String(fmt(a.width * 1.5)) } };
    }
    case 'arrow':
      return { tag: 'path', attrs: { ...stroke, d: arrowPath(p0, p1 ?? p0, a.width) } };
    case 'text': {
      if (!a.text?.trim()) return null;
      const size = Math.max(14, a.width * 6);
      return {
        tag: 'text',
        text: a.text,
        attrs: {
          x: String(fmt(p0.x)),
          y: String(fmt(p0.y)),
          fill: a.color,
          stroke: haloFor(a.color),
          'stroke-width': String(fmt(size / 8)),
          'paint-order': 'stroke',
          'font-size': String(fmt(size)),
          'font-family': 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif',
          'font-weight': '600',
          'dominant-baseline': 'hanging',
        },
      };
    }
  }
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Calque d'annotations posé sur la scène. Inactif, il laisse passer les clics (la lecture se pilote normalement) ;
 * actif, il capte le pointeur et dessine avec l'outil, la couleur et la taille courants.
 */
export class AnnotationLayer {
  readonly el: SVGSVGElement;
  tool: AnnotationTool = 'pen';
  color = ANNOTATION_COLORS[0]!;
  sizeFactor = 1;
  private items: Annotation[] = [];
  private draft: Annotation | null = null;
  private textInput: HTMLInputElement | null = null;
  private activeFlag = false;
  /** Appelé après chaque changement (ajout, annulation, effacement) — la barre d'outils met à jour ses boutons. */
  onChange: () => void = () => undefined;
  /** Le cadre du lecteur pivote d'un quart de tour (orientation de lecture, voir `needsQuarterTurn`) : le pointeur est converti en conséquence. */
  quarterTurn = false;

  constructor(
    private readonly doc: Document,
    private readonly stage: { width: number; height: number },
    host: HTMLElement,
    /** Élément de référence pour placer le champ de saisie d'un texte (le lecteur). */
    private readonly overlayHost: HTMLElement,
  ) {
    this.el = doc.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
    this.el.setAttribute('class', 'tm-annotations');
    this.el.setAttribute('viewBox', `0 0 ${stage.width} ${stage.height}`);
    this.el.setAttribute('width', String(stage.width));
    this.el.setAttribute('height', String(stage.height));
    this.el.setAttribute('aria-hidden', 'true');
    this.el.addEventListener('pointerdown', this.onPointerDown);
    host.appendChild(this.el);
  }

  get active(): boolean {
    return this.activeFlag;
  }

  set active(on: boolean) {
    this.activeFlag = on;
    this.el.classList.toggle('tm-annotations--active', on);
    if (!on) this.commitText();
  }

  /** Annotations posées (copie). */
  get annotations(): Annotation[] {
    return this.items.map((a) => ({ ...a, points: a.points.map((p) => ({ ...p })) }));
  }

  get strokeWidth(): number {
    return baseStrokeWidth(this.stage.width) * this.sizeFactor;
  }

  add(annotation: Annotation): void {
    if (!annotationShape(annotation)) return;
    this.items.push(annotation);
    this.render();
    this.onChange();
  }

  undo(): void {
    if (this.items.pop()) {
      this.render();
      this.onChange();
    }
  }

  clear(): void {
    this.cancelText();
    this.draft = null;
    if (this.items.length === 0) return;
    this.items = [];
    this.render();
    this.onChange();
  }

  /** Point du pointeur, en coordonnées de scène. */
  toStage(clientX: number, clientY: number): AnnotationPoint {
    const box = this.el.getBoundingClientRect();
    // Cadre pivoté : la boîte à l'écran est couchée (largeur à l'écran = hauteur de la scène).
    const shownWidth = this.quarterTurn ? box.height : box.width;
    const shownHeight = this.quarterTurn ? box.width : box.height;
    const sx = shownWidth > 0 ? this.stage.width / shownWidth : 1;
    const sy = shownHeight > 0 ? this.stage.height / shownHeight : 1;
    const local = toFrameLocal(clientX, clientY, box, this.quarterTurn);
    return { x: local.x * sx, y: local.y * sy };
  }

  /** SVG autonome (dimensions de la scène), prêt à être rastérisé par-dessus la capture de la scène. */
  serialize(): string {
    const clone = this.el.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', SVG_NS);
    clone.removeAttribute('class');
    clone.removeAttribute('style');
    return new XMLSerializer().serializeToString(clone);
  }

  destroy(): void {
    this.cancelText();
    this.el.removeEventListener('pointerdown', this.onPointerDown);
    this.el.remove();
  }

  private render(): void {
    while (this.el.lastChild) this.el.lastChild.remove();
    for (const item of this.draft ? [...this.items, this.draft] : this.items) {
      const shape = annotationShape(item);
      if (!shape) continue;
      const node = this.doc.createElementNS(SVG_NS, shape.tag);
      for (const [k, v] of Object.entries(shape.attrs)) node.setAttribute(k, v);
      if (shape.text !== undefined) node.textContent = shape.text;
      this.el.appendChild(node);
    }
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    if (!this.activeFlag || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const start = this.toStage(event.clientX, event.clientY);
    if (this.tool === 'text') {
      this.openText(start, event.clientX, event.clientY);
      return;
    }
    this.commitText();
    this.draft = { tool: this.tool, color: this.color, width: this.strokeWidth, points: [start] };
    this.el.setPointerCapture?.(event.pointerId);
    const move = (e: PointerEvent) => {
      if (!this.draft) return;
      const p = this.toStage(e.clientX, e.clientY);
      if (this.draft.tool === 'pen' || this.draft.tool === 'highlight') {
        const last = this.draft.points[this.draft.points.length - 1]!;
        if (Math.hypot(p.x - last.x, p.y - last.y) < 1.5) return; // points trop serrés : inutiles
        this.draft.points.push(p);
      } else {
        this.draft.points = [start, p];
      }
      this.render();
    };
    const end = () => {
      this.el.removeEventListener('pointermove', move);
      this.el.removeEventListener('pointerup', end);
      this.el.removeEventListener('pointercancel', end);
      const done = this.draft;
      this.draft = null;
      // Un clic sans glisser ne crée ni cadre ni flèche vides ; un clic au crayon laisse un point.
      if (done && (done.tool === 'pen' || done.tool === 'highlight' || done.points.length === 2)) this.add(done);
      else this.render();
    };
    this.el.addEventListener('pointermove', move);
    this.el.addEventListener('pointerup', end);
    this.el.addEventListener('pointercancel', end);
  };

  /** Champ de saisie à l'endroit cliqué ; Entrée (ou clic ailleurs) pose le texte, Échap annule. */
  private openText(at: AnnotationPoint, clientX: number, clientY: number): void {
    this.commitText();
    const input = this.doc.createElement('input');
    input.type = 'text';
    input.className = 'tm-annotate-input';
    input.placeholder = 'Votre note…';
    input.setAttribute('aria-label', 'Texte de l’annotation');
    const local = toFrameLocal(clientX, clientY, this.overlayHost.getBoundingClientRect(), this.quarterTurn);
    input.style.left = `${local.x}px`;
    input.style.top = `${local.y}px`;
    input.style.color = this.color;
    const width = this.strokeWidth;
    const color = this.color;
    input.dataset['x'] = String(at.x);
    input.dataset['y'] = String(at.y);
    input.addEventListener('keydown', (e) => {
      e.stopPropagation(); // les touches tapées ne pilotent pas la lecture
      if (e.key === 'Enter') this.commitText();
      else if (e.key === 'Escape') this.cancelText();
    });
    input.addEventListener('pointerdown', (e) => e.stopPropagation());
    input.addEventListener('click', (e) => e.stopPropagation());
    input.addEventListener('blur', () => this.commitText());
    this.textInput = input;
    (input as HTMLInputElement & { annotation?: Pick<Annotation, 'color' | 'width'> }).annotation = { color, width };
    this.overlayHost.appendChild(input);
    input.focus();
  }

  private commitText(): void {
    const input = this.textInput;
    if (!input) return;
    this.textInput = null;
    const meta = (input as HTMLInputElement & { annotation?: Pick<Annotation, 'color' | 'width'> }).annotation;
    const text = input.value.trim();
    input.remove();
    if (text && meta) this.add({ tool: 'text', color: meta.color, width: meta.width, points: [{ x: Number(input.dataset['x']), y: Number(input.dataset['y']) }], text });
  }

  private cancelText(): void {
    const input = this.textInput;
    this.textInput = null;
    input?.remove();
  }
}

export interface AnnotationToolbarActions {
  capture: () => void;
  close: () => void;
  /** Démarre/arrête l'enregistrement vidéo ; absent : pas de bouton (fonction désactivée ou non prise en charge). */
  record?: () => void;
}

/**
 * Barre d'outils du mode annotation : outils, couleurs, tailles, annuler, tout effacer, capturer, terminer.
 * Se tient en haut du lecteur, au-dessus de la scène.
 */
export class AnnotationToolbar {
  readonly el: HTMLDivElement;
  private readonly toolButtons = new Map<AnnotationTool, HTMLButtonElement>();
  private readonly colorButtons = new Map<string, HTMLButtonElement>();
  private readonly sizeButtons = new Map<number, HTMLButtonElement>();
  private readonly undoButton: HTMLButtonElement;
  private readonly clearButton: HTMLButtonElement;
  private readonly recordButton: HTMLButtonElement | null;
  private readonly status: HTMLSpanElement;

  constructor(
    doc: Document,
    private readonly layer: AnnotationLayer,
    actions: AnnotationToolbarActions,
  ) {
    this.el = doc.createElement('div');
    this.el.className = 'tm-annotate-bar';
    this.el.setAttribute('role', 'toolbar');
    this.el.setAttribute('aria-label', 'Annotations');
    // Les clics sur la barre ne font pas avancer la lecture.
    this.el.addEventListener('click', (e) => e.stopPropagation());
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());

    const button = (label: string, title: string, action: () => void, extraClass = '') => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      if (extraClass) b.className = extraClass;
      b.addEventListener('click', action);
      this.el.appendChild(b);
      return b;
    };
    const separator = () => {
      const s = doc.createElement('span');
      s.className = 'tm-annotate-bar__sep';
      this.el.appendChild(s);
    };

    for (const tool of ANNOTATION_TOOLS) {
      const { icon, label } = ANNOTATION_TOOL_LABELS[tool];
      this.toolButtons.set(
        tool,
        button(icon, label, () => {
          layer.tool = tool;
          this.refresh();
        }),
      );
    }
    separator();
    for (const color of ANNOTATION_COLORS) {
      const b = button('', `Couleur ${color}`, () => {
        layer.color = color;
        this.refresh();
      }, 'tm-annotate-bar__color');
      b.style.setProperty('--tm-swatch', color);
      this.colorButtons.set(color, b);
    }
    separator();
    for (const { factor, label } of ANNOTATION_SIZES) {
      const b = button('', `Épaisseur : ${label}`, () => {
        layer.sizeFactor = factor;
        this.refresh();
      }, 'tm-annotate-bar__size');
      b.style.setProperty('--tm-dot', `${Math.round(4 + factor * 5)}px`);
      this.sizeButtons.set(factor, b);
    }
    separator();
    this.undoButton = button('↶', 'Annuler la dernière annotation (Ctrl+Z)', () => layer.undo());
    this.clearButton = button('🗑', 'Tout effacer', () => layer.clear());
    separator();
    button('📷', 'Capturer l’écran (image PNG enregistrée sur cet appareil)', actions.capture, 'tm-annotate-bar__capture');
    this.recordButton = actions.record ? button('⏺', RECORD_TITLES.start, actions.record, 'tm-record') : null;
    button('✕', 'Fermer : efface les annotations et reprend la lecture', actions.close);
    this.status = doc.createElement('span');
    this.status.className = 'tm-annotate-bar__status';
    this.status.setAttribute('role', 'status');
    this.el.appendChild(this.status);

    layer.onChange = () => this.refresh();
    this.refresh();
  }

  /** Message bref (capture réussie, échec…), effacé au bout de quelques secondes. */
  say(message: string): void {
    this.status.textContent = message;
    const view = this.el.ownerDocument.defaultView;
    view?.setTimeout(() => {
      if (this.status.textContent === message) this.status.textContent = '';
    }, 4000);
  }

  /** Bouton ⏺/⏹ selon qu'un enregistrement vidéo est en cours. */
  setRecording(on: boolean): void {
    if (this.recordButton) applyRecordButton(this.recordButton, on);
  }

  refresh(): void {
    for (const [tool, b] of this.toolButtons) b.setAttribute('aria-pressed', String(tool === this.layer.tool));
    for (const [color, b] of this.colorButtons) b.setAttribute('aria-pressed', String(color === this.layer.color));
    for (const [factor, b] of this.sizeButtons) b.setAttribute('aria-pressed', String(factor === this.layer.sizeFactor));
    const empty = this.layer.annotations.length === 0;
    this.undoButton.disabled = empty;
    this.clearButton.disabled = empty;
  }
}

/** Infobulles du bouton d'enregistrement vidéo (barre de contrôles et barre d'annotation). */
export const RECORD_TITLES = {
  start: 'Enregistrer une vidéo de l’écran (lecture et annotations, fichier sur cet appareil) — touche R',
  stop: 'Arrêter l’enregistrement et enregistrer la vidéo',
} as const;

/** Met un bouton d'enregistrement dans l'état « en cours » (⏹, rouge) ou « prêt » (⏺). */
export function applyRecordButton(button: HTMLButtonElement, on: boolean): void {
  button.textContent = on ? '⏹' : '⏺';
  button.title = on ? RECORD_TITLES.stop : RECORD_TITLES.start;
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-pressed', String(on));
  button.classList.toggle('tm-record--on', on);
}

/** Charge une image (Blob ou URL) : `decode` quand il existe, sinon l'événement `load`. */
function loadImage(doc: Document, src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = doc.createElement('img');
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image illisible pour la capture'));
    img.src = src;
  });
}

/**
 * Image finale : la capture de la scène (`sceneBlob`, PNG à la taille de la scène) avec le SVG des annotations
 * dessiné par-dessus. Renvoie un PNG.
 */
export async function composeScreenshot(doc: Document, sceneBlob: Blob, annotationsSvg: string, width: number, height: number): Promise<Blob> {
  const canvas = doc.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexte canevas 2D indisponible');
  const sceneUrl = URL.createObjectURL(sceneBlob);
  try {
    ctx.drawImage(await loadImage(doc, sceneUrl), 0, 0, width, height);
  } finally {
    URL.revokeObjectURL(sceneUrl);
  }
  ctx.drawImage(await loadImage(doc, `data:image/svg+xml;charset=utf-8,${encodeURIComponent(annotationsSvg)}`), 0, 0, width, height);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Image trop grande pour être capturée'))), 'image/png'));
}

/** Base de nom de fichier sûre tirée d'un titre : minuscules, sans accents, mots séparés par « - ». */
export function fileNameBase(title: string): string {
  return (
    title
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'turbomedia'
  );
}

/** Nom de fichier de capture sûr : « titre-sequence-2-etape-3.png ». */
export function screenshotFileName(title: string, sequence: number, step: number): string {
  return `${fileNameBase(title)}-sequence-${sequence}-etape-${step}.png`;
}

/** Enregistre un fichier sur l'appareil (téléchargement), y compris pour une page ouverte en `file://`. */
export function saveBlob(doc: Document, blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url;
  link.download = fileName;
  link.style.display = 'none';
  doc.body.appendChild(link);
  link.click();
  link.remove();
  doc.defaultView?.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
