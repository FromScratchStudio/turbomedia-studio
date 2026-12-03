import type { AudioEffects } from '@turbomedia/core';

/**
 * Le calque a-t-il besoin du graphe Web Audio ? Seulement pour ce que l'élément `<audio>`/`<video>` ne
 * sait pas faire seul : effets (égaliseur, filtre, compresseur, réverbération) et panoramique. Le
 * volume (0–1) et la coupure du son se règlent nativement sur l'élément.
 *
 * Pourquoi ne pas tout router par défaut : un média relié à Web Audio ne sort PLUS que par lui. Si le
 * contexte audio est suspendu (politique d'autoplay) ou si le navigateur refuse de lui laisser lire le
 * média (autre origine sans CORS, page ouverte en `file://`), on n'entend alors RIEN — même sans effet.
 */
export function needsWebAudio(effects: AudioEffects, pan: number): boolean {
  return (
    Math.abs(pan) > 1e-3 ||
    effects.eq.low !== 0 ||
    effects.eq.mid !== 0 ||
    effects.eq.high !== 0 ||
    effects.filter.type !== 'none' ||
    effects.compressor.enabled ||
    effects.reverb.mix > 0
  );
}

/**
 * Web Audio peut-il lire le son de ce média ? Sinon `createMediaElementSource` produirait du silence
 * (restriction CORS) : média d'une autre origine (sans en-têtes CORS, l'élément n'en demande pas), ou
 * fichier local (`file://`, considéré comme une origine opaque par les navigateurs). `blob:`/`data:`
 * (éditeur, médias intégrés) et même origine que la page : sûrs.
 */
export function webAudioCanRead(url: string, pageOrigin: string | null): boolean {
  if (url.startsWith('blob:') || url.startsWith('data:')) return true;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'file:') return false;
    return pageOrigin !== null && pageOrigin !== 'null' && parsed.origin === pageOrigin;
  } catch {
    return false;
  }
}

/** Le refus de `play()` est-il celui de la politique d'autoplay (lecture avec son sans geste de l'utilisateur) ? */
export const isAutoplayRefusal = (error: unknown): boolean => (error as { name?: string } | null)?.name === 'NotAllowedError';
