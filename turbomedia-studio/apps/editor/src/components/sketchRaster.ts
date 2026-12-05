import { renderRough } from '@turbomedia/player';
import type { RoughContent } from '@turbomedia/core';

/**
 * Pixels d'un croquis (calques liés `only`) sur son propre plan de travail, ramené à `maxSide` px au plus —
 * la référence du pot de peinture quand il se règle sur le croquis seul. Rendu « de mesure » (`plain`) : la
 * forme des traits, sans texture ni opacité, pour que le grain d'un crayon ne perce pas les murs.
 * `scale` = pixels échantillonnés par unité du croquis.
 */
export async function rasterizeRough(rough: RoughContent, only: readonly number[], maxSide = 1024): Promise<{ image: ImageData; scale: number }> {
  const scale = Math.min(1, maxSide / Math.max(rough.width, rough.height));
  const width = Math.max(1, Math.round(rough.width * scale));
  const height = Math.max(1, Math.round(rough.height * scale));
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('width', String(width));
  svg.setAttribute('height', String(height));
  renderRough(svg, rough, { plain: true, only });
  svg.setAttribute('preserveAspectRatio', 'none');

  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Rendu du croquis impossible'));
    img.src = url;
  });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Contexte canevas 2D indisponible');
  ctx.drawImage(image, 0, 0, width, height);
  return { image: ctx.getImageData(0, 0, width, height), scale };
}
