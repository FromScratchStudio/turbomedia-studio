import type { Asset } from '@turbomedia/core';

export type Thumbnail =
  | { kind: 'image'; url: string }
  | { kind: 'video'; url: string }
  | { kind: 'audio'; peaks: number[] };

type Listener = () => void;

const PEAK_COUNT = 160;
const PROBE_TIMEOUT = 10_000;

/**
 * Miniatures de la timeline, dérivées des URL déjà résolues par `AssetUrlCache` :
 * l'image elle-même pour une image, la première frame décodée pour une vidéo,
 * les crêtes du signal pour un son. Calculées à la demande (`ensure`) et mises en cache par chemin d'asset.
 */
export class ThumbnailCache {
  private readonly entries = new Map<string, Thumbnail>();
  private readonly pending = new Set<string>();
  private readonly listeners = new Set<Listener>();
  private version = 0;

  readonly getVersion = (): number => this.version;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly resolve = (asset: Asset): Thumbnail | undefined => this.entries.get(asset.src);

  /** Oublie la miniature de ces chemins (après un remplacement de fichier par ex.). */
  readonly invalidate = (paths: readonly string[]): void => {
    for (const path of paths) this.entries.delete(path);
  };

  /** Lance la génération si besoin ; asynchrone, les abonnés sont notifiés une fois le résultat prêt. */
  ensure(asset: Asset, url: string): void {
    if (!url || asset.type === 'embed' || asset.type === 'html' || asset.type === 'code') return;
    if (this.entries.has(asset.src) || this.pending.has(asset.src)) return;
    this.pending.add(asset.src);
    const done = (value: Thumbnail | null) => {
      this.pending.delete(asset.src);
      if (value) this.entries.set(asset.src, value);
      this.version += 1;
      for (const listener of this.listeners) listener();
    };
    if (asset.type === 'image') {
      done({ kind: 'image', url });
    } else if (asset.type === 'video') {
      captureVideoFrame(url).then((frame) => done(frame ? { kind: 'video', url: frame } : null)).catch(() => done(null));
    } else {
      computeAudioPeaks(url).then((peaks) => done(peaks ? { kind: 'audio', peaks } : null)).catch(() => done(null));
    }
  }
}

/** Capture la première frame décodée d'une vidéo (léger décalage pour éviter une frame noire). */
function captureVideoFrame(url: string): Promise<string | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.playsInline = true;

    const timeout = setTimeout(() => resolve(null), PROBE_TIMEOUT);
    const finish = (result: string | null) => {
      clearTimeout(timeout);
      resolve(result);
    };

    video.onloadeddata = () => {
      try {
        video.currentTime = Math.min(0.05, (video.duration || 0.1) / 2);
      } catch {
        finish(null);
      }
    };
    video.onseeked = () => {
      try {
        const width = 160;
        const ratio = video.videoWidth > 0 ? video.videoHeight / video.videoWidth : 9 / 16;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = Math.max(1, Math.round(width * ratio));
        canvas.getContext('2d')?.drawImage(video, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', 0.6));
      } catch {
        finish(null);
      }
    };
    video.onerror = () => finish(null);
    video.src = url;
  });
}

/** Crêtes d'amplitude du premier canal, ré-échantillonnées sur `PEAK_COUNT` points. */
async function computeAudioPeaks(url: string): Promise<number[] | null> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  const buffer = await (await fetch(url)).arrayBuffer();
  const ctx = new Ctx();
  try {
    const audio = await ctx.decodeAudioData(buffer);
    const channel = audio.getChannelData(0);
    const blockSize = Math.max(1, Math.floor(channel.length / PEAK_COUNT));
    const peaks: number[] = [];
    for (let i = 0; i < PEAK_COUNT; i++) {
      let max = 0;
      const start = i * blockSize;
      const end = Math.min(start + blockSize, channel.length);
      for (let j = start; j < end; j++) {
        const v = Math.abs(channel[j]!);
        if (v > max) max = v;
      }
      peaks.push(max);
    }
    return peaks;
  } finally {
    void ctx.close();
  }
}
