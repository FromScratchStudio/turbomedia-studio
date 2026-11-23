import { assetPathFor, createId, detectAssetType, type Asset } from '@turbomedia/core';
import type { ProjectFiles } from '../storage/types';

type MediaMeta = Pick<Asset, 'width' | 'height' | 'duration'>;

const PROBE_TIMEOUT = 10_000;

function withTimeout<T>(promise: Promise<T>, fallback: T): Promise<T> {
  return Promise.race([promise, new Promise<T>((resolve) => setTimeout(() => resolve(fallback), PROBE_TIMEOUT))]);
}

/** Lit dimensions et durée d'un média local, sans bloquer l'import en cas d'échec. */
export function probeMedia(type: Asset['type'], file: Blob): Promise<MediaMeta> {
  if (type !== 'image' && type !== 'video' && type !== 'audio') return Promise.resolve({});
  const url = URL.createObjectURL(file);
  const probe = new Promise<MediaMeta>((resolve) => {
    if (type === 'image') {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth > 0 ? { width: img.naturalWidth, height: img.naturalHeight } : {});
      img.onerror = () => resolve({});
      img.src = url;
      return;
    }
    const media = document.createElement(type);
    media.preload = 'metadata';
    media.onloadedmetadata = () => {
      const meta: MediaMeta = {};
      if (Number.isFinite(media.duration)) meta.duration = Math.round(media.duration * 1000);
      if (media instanceof HTMLVideoElement && media.videoWidth > 0) {
        meta.width = media.videoWidth;
        meta.height = media.videoHeight;
      }
      resolve(meta);
    };
    media.onerror = () => resolve({});
    media.src = url;
  });
  return withTimeout(probe, {}).finally(() => URL.revokeObjectURL(url));
}

const baseName = (fileName: string) => fileName.replace(/\.[^.]+$/, '');

export interface ImportResult {
  assets: Asset[];
  rejected: string[];
}

/** Copie les fichiers dans `assets/` du projet et renvoie les descriptions d'assets correspondantes. */
export async function importFiles(fileList: Iterable<File>, files: ProjectFiles): Promise<ImportResult> {
  const result: ImportResult = { assets: [], rejected: [] };
  for (const file of fileList) {
    const type = detectAssetType(file.name, file.type);
    if (!type) {
      result.rejected.push(file.name);
      continue;
    }
    const id = createId();
    const src = assetPathFor(id, file.name);
    await files.writeBlob(src, file);
    const meta = await probeMedia(type, file);
    result.assets.push({ id, type, name: baseName(file.name), src, originalName: file.name, ...meta });
  }
  return result;
}

/** Ressource embarquée par URL (vidéo YouTube/Vimeo, page web, carte…). */
export function createEmbedAsset(url: string, name: string): Asset {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Seules les URL http(s) sont acceptées');
  return { id: createId(), type: 'embed', name: name.trim() || parsed.hostname, src: parsed.href, width: 1280, height: 720 };
}
