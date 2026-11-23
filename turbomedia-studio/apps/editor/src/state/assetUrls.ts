import { isExternalUrl, type Asset } from '@turbomedia/core';
import type { ProjectFiles } from '../storage/types';

type Listener = () => void;

/**
 * Cache synchrone des URL d'assets : le rendu a besoin d'une URL immédiate,
 * alors qu'en mode navigateur elle est obtenue de façon asynchrone (object URL).
 */
export class AssetUrlCache {
  private readonly urls = new Map<string, string>();
  private readonly listeners = new Set<Listener>();
  private version = 0;

  constructor(private readonly files: ProjectFiles) {}

  readonly getVersion = (): number => this.version;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly resolve = (asset: Asset): string => (isExternalUrl(asset.src) ? asset.src : (this.urls.get(asset.src) ?? ''));

  /** Oublie les URL mises en cache pour ces chemins, pour forcer leur rechargement par `load`. */
  readonly invalidate = (paths: readonly string[]): void => {
    for (const path of paths) this.urls.delete(path);
  };

  /** Charge les URL manquantes ; les échecs (fichier supprimé…) sont renvoyés sans interrompre les autres. */
  async load(assets: readonly Asset[]): Promise<Asset[]> {
    const missing = assets.filter((a) => !isExternalUrl(a.src) && !this.urls.has(a.src));
    if (missing.length === 0) return [];
    const failed: Asset[] = [];
    await Promise.all(
      missing.map(async (asset) => {
        try {
          this.urls.set(asset.src, await this.files.fileUrl(asset.src));
        } catch {
          failed.push(asset);
        }
      }),
    );
    this.version += 1;
    for (const listener of this.listeners) listener();
    return failed;
  }
}
