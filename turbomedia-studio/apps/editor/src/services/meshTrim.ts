import { transparentCells } from '@turbomedia/core';

/** Résolution d'analyse (plus grand côté) : largement suffisante pour repérer des cellules de maillage (48 au plus par côté). */
const ANALYSIS_SIZE = 256;

/**
 * Cellules du maillage `cols` × `rows` entièrement transparentes dans l'image `url` (voir
 * `transparentCells`). L'éditeur lit les pixels de ses propres fichiers (même origine) : ce calcul fait
 * une fois ici est mémorisé dans le projet (`DeformMesh.cull`), le player n'a jamais à le refaire.
 */
export async function computeTransparentCells(url: string, cols: number, rows: number): Promise<number[]> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const w0 = img.naturalWidth || ANALYSIS_SIZE;
  const h0 = img.naturalHeight || ANALYSIS_SIZE;
  const scale = Math.min(1, ANALYSIS_SIZE / Math.max(w0, h0));
  const width = Math.max(1, Math.round(w0 * scale));
  const height = Math.max(1, Math.round(h0 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Contexte canevas 2D indisponible');
  ctx.drawImage(img, 0, 0, width, height);
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const alpha = new Uint8Array(width * height);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]!;
  return transparentCells(alpha, width, height, cols, rows);
}
