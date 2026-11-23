import { assetPathFor, backupPathFor, detectAssetType, isExternalUrl, type Asset, type AssetFileReplacement } from '@turbomedia/core';
import type { ProjectFiles } from '../storage/types';
import { probeMedia } from './assetImport';

/** Le fichier choisi n'est pas du même type que l'asset remplacé. */
export class AssetTypeMismatchError extends Error {}

/**
 * Archive le fichier actuel de l'asset dans `assets/.backup/<date>/`, écrit le nouveau à sa place
 * (même id d'asset conservé) et renvoie les informations à fusionner dans le projet via
 * `replaceAssetRecord`. Ne touche pas au document projet : l'appelant doit appliquer le résultat
 * dans un `store.updateProject` pour éviter d'écraser des modifications concurrentes.
 */
export async function replaceAssetFile(asset: Asset, file: File, files: ProjectFiles): Promise<AssetFileReplacement> {
  if (isExternalUrl(asset.src)) throw new Error('Impossible de remplacer un asset embarqué par URL');

  const type = detectAssetType(file.name, file.type);
  if (!type || type !== asset.type) {
    throw new AssetTypeMismatchError(`Le fichier doit être du même type que l'asset remplacé (« ${asset.type} »)`);
  }

  const oldFileName = asset.src.slice(asset.src.lastIndexOf('/') + 1);
  const backup = backupPathFor(new Date(), oldFileName);
  await files.writeBlob(backup, await files.readBlob(asset.src));

  const src = assetPathFor(asset.id, file.name);
  await files.writeBlob(src, file);
  if (src !== asset.src) await files.deleteBlob(asset.src);

  const meta = await probeMedia(type, file);
  return { src, originalName: file.name, backup, ...meta };
}
