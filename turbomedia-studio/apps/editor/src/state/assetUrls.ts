import { isExternalUrl } from '@turbomedia/core';
import type { ProjectFiles } from '../storage/types';

type Listener = () => void;
/** Un `Asset` et une `CustomFont` n'ont que `src` en commun — c'est tout ce dont ce cache a besoin. */
type Sourced = { src: string };

/**
 * Cache synchrone des URL d'assets (et de polices importées, même mécanisme) : le rendu a besoin d'une
 * URL immédiate, alors qu'en mode navigateur elle est obtenue de façon asynchrone (object URL).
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

  readonly resolve = (item: Sourced): string => (isExternalUrl(item.src) ? item.src : (this.urls.get(item.src) ?? ''));

  /** Oublie les URL mises en cache pour ces chemins, pour forcer leur rechargement par `load`. */
  readonly invalidate = (paths: readonly string[]): void => {
    for (const path of paths) this.urls.delete(path);
  };

  /** Charge les URL manquantes ; les échecs (fichier supprimé…) sont renvoyés sans interrompre les autres. */
  async load<T extends Sourced>(items: readonly T[]): Promise<T[]> {
    const missing = items.filter((a) => !isExternalUrl(a.src) && !this.urls.has(a.src));
    if (missing.length === 0) return [];
    const failed: T[] = [];
    await Promise.all(
      missing.map(async (item) => {
        try {
          this.urls.set(item.src, await this.files.fileUrl(item.src));
        } catch {
          failed.push(item);
        }
      }),
    );
    this.version += 1;
    for (const listener of this.listeners) listener();
    return failed;
  }
}
