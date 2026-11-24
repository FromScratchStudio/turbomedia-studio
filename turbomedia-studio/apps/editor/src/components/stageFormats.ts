/** Catalogue de formats de scène (ratios courants + formats papier), partagé par la création de projet et l'inspecteur. */

export interface StageFormat {
  id: string;
  label: string;
  width: number;
  height: number;
}

export interface StageFormatGroup {
  label: string;
  formats: StageFormat[];
}

/** Papier ISO 216, converti en px à 96 DPI (1 px CSS = 1/96 pouce) ; toujours défini en portrait. */
const PAPER_DPI = 96;
const mmToPx = (mm: number) => Math.round((mm / 25.4) * PAPER_DPI);
const paper = (id: string, label: string, widthMm: number, heightMm: number): StageFormat => ({
  id,
  label: `${label} — ${widthMm} × ${heightMm} mm`,
  width: mmToPx(widthMm),
  height: mmToPx(heightMm),
});

export const RATIO_FORMATS: StageFormat[] = [
  { id: 'square', label: 'Carré 1:1 — 1080 × 1080', width: 1080, height: 1080 },
  { id: '16:9', label: 'Paysage 16:9 — 1920 × 1080', width: 1920, height: 1080 },
  { id: '9:16', label: 'Portrait mobile 9:16 — 1080 × 1920', width: 1080, height: 1920 },
  { id: '4:3', label: 'Classique 4:3 — 1440 × 1080', width: 1440, height: 1080 },
  { id: '3:4', label: 'Portrait 3:4 — 1080 × 1440', width: 1080, height: 1440 },
  { id: '3:2', label: 'Photo 3:2 — 1620 × 1080', width: 1620, height: 1080 },
  { id: '2:3', label: 'Photo portrait 2:3 — 1080 × 1620', width: 1080, height: 1620 },
  { id: '2:1', label: 'Panoramique 2:1 — 2048 × 1024', width: 2048, height: 1024 },
  { id: '1:2', label: 'Panoramique portrait 1:2 — 1024 × 2048', width: 1024, height: 2048 },
  { id: '21:9', label: 'Ultra-large 21:9 — 2560 × 1080', width: 2560, height: 1080 },
];

export const PAPER_FORMATS: StageFormat[] = [
  paper('a4', 'A4', 210, 297),
  paper('a5', 'A5', 148, 210),
  paper('b5', 'B5', 176, 250),
];

export const STAGE_FORMAT_GROUPS: StageFormatGroup[] = [
  { label: 'Ratios courants', formats: RATIO_FORMATS },
  { label: 'Formats papier', formats: PAPER_FORMATS },
];

export const ALL_STAGE_FORMATS: StageFormat[] = [...RATIO_FORMATS, ...PAPER_FORMATS];

export function findStageFormat(width: number, height: number): StageFormat | undefined {
  return ALL_STAGE_FORMATS.find((f) => f.width === width && f.height === height);
}

/** Dimensions pour un ratio libre (ex. « 5:4 »), en conservant approximativement la surface actuelle. */
export function sizeForCustomRatio(ratio: string, current: { width: number; height: number }): { width: number; height: number } | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*[:/]\s*(\d+(?:\.\d+)?)\s*$/.exec(ratio);
  if (!match) return null;
  const [, w, h] = match;
  const r = Number(w) / Number(h);
  if (!Number.isFinite(r) || r <= 0) return null;
  const area = Math.max(1, current.width) * Math.max(1, current.height);
  const width = Math.max(16, Math.round(Math.sqrt(area * r)));
  const height = Math.max(16, Math.round(width / r));
  return { width, height };
}
