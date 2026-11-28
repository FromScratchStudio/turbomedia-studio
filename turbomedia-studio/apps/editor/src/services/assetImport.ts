import { assetPathFor, createId, detectAssetType, fontPathFor, isFontFile, type Asset, type CustomFont } from '@turbomedia/core';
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

/**
 * Importe le fichier de police propre à l'utilisateur (son propre fichier, sous la licence qui lui
 * appartient — voir `CustomFont`), copié dans `fonts/` du projet et chargé à la demande (pas embarqué
 * dans le logiciel, contrairement au catalogue intégré). `fontFamily` est dérivé du nom de fichier
 * (unique via l'id pour éviter toute collision avec une police déjà enregistrée dans le document).
 */
export async function importFont(file: File, files: ProjectFiles): Promise<CustomFont> {
  if (!isFontFile(file.name)) throw new Error('Formats de police acceptés : .ttf, .otf, .woff, .woff2');
  const id = createId();
  const src = fontPathFor(id, file.name);
  await files.writeBlob(src, file);
  return { id, name: baseName(file.name), fontFamily: `tm-custom-${id}`, src };
}

/** Ressource embarquée par URL (vidéo YouTube/Vimeo, page web, carte…). */
export function createEmbedAsset(url: string, name: string): Asset {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Seules les URL http(s) sont acceptées');
  return { id: createId(), type: 'embed', name: name.trim() || parsed.hostname, src: parsed.href, width: 1280, height: 720 };
}

/** Préfixe des assets `code` : le src est l'extrait HTML collé, encodé en URI de données (pas de fichier). */
const CODE_DATA_PREFIX = 'data:text/html;charset=utf-8,';

function codeAssetSrc(html: string): string {
  const trimmed = html.trim();
  if (!trimmed) throw new Error('Collez un code HTML (ex. le code « Intégrer » de YouTube)');
  return `${CODE_DATA_PREFIX}${encodeURIComponent(trimmed)}`;
}

/** Composant embarqué défini par un extrait HTML collé (code « Intégrer » YouTube, widget tiers…). */
export function createCodeAsset(html: string, name: string): Asset {
  return { id: createId(), type: 'code', name: name.trim() || 'Code intégré', src: codeAssetSrc(html), width: 1280, height: 720 };
}

/** Remplace le code d'un asset `code` existant (même id), pour l'éditer depuis le panneau de ressources. */
export function updateCodeAsset(asset: Asset, html: string, name: string): Asset {
  return { ...asset, name: name.trim() || asset.name, src: codeAssetSrc(html) };
}

/** Code HTML d'origine d'un asset `code`, pour pré-remplir le formulaire d'édition. */
export function htmlFromCodeAsset(asset: Asset): string {
  return asset.src.startsWith(CODE_DATA_PREFIX) ? decodeURIComponent(asset.src.slice(CODE_DATA_PREFIX.length)) : '';
}
