/** Tolérance (s) pour considérer un clic comme visant un marqueur existant plutôt qu'en créer un nouveau. */
export const MARKER_EPSILON = 0.03;

/** Une section dérivée des marqueurs : bornes en secondes dans le signal source. */
export interface SliceRange {
  index: number;
  start: number;
  end: number;
}

/** Ajoute un marqueur de coupe (secondes), trié, sans doublon proche. */
export function addSliceMarker(markers: readonly number[], time: number, epsilon = MARKER_EPSILON): number[] {
  if (markers.some((m) => Math.abs(m - time) < epsilon)) return [...markers];
  return [...markers, time].sort((a, b) => a - b);
}

/** Retire le marqueur le plus proche de `time`, s'il y en a un à moins de `epsilon`. */
export function removeNearestMarker(markers: readonly number[], time: number, epsilon = MARKER_EPSILON): number[] {
  let nearest: number | undefined;
  let nearestDistance = Infinity;
  for (const m of markers) {
    const d = Math.abs(m - time);
    if (d < epsilon && d < nearestDistance) {
      nearest = m;
      nearestDistance = d;
    }
  }
  return nearest === undefined ? [...markers] : markers.filter((m) => m !== nearest);
}

/** Bascule un marqueur à cette position : retire le plus proche existant, sinon en ajoute un. */
export function toggleSliceMarker(markers: readonly number[], time: number, epsilon = MARKER_EPSILON): number[] {
  const removed = removeNearestMarker(markers, time, epsilon);
  return removed.length !== markers.length ? removed : addSliceMarker(markers, time, epsilon);
}

/** Déplace le marqueur à `index` vers `time`, borné entre ses voisins immédiats (et les bornes du signal) pour ne jamais inverser l'ordre des sections. */
export function moveSliceMarker(markers: readonly number[], index: number, time: number, duration: number): number[] {
  if (index < 0 || index >= markers.length) return [...markers];
  const margin = 0.005;
  const min = (index > 0 ? markers[index - 1]! : 0) + margin;
  const max = (index < markers.length - 1 ? markers[index + 1]! : duration) - margin;
  const next = [...markers];
  next[index] = Math.min(max, Math.max(min, time));
  return next;
}

/** `count` sections de longueur égale — point de départ pratique avant d'affiner à la main. */
export function equalSliceMarkers(duration: number, count: number): number[] {
  const markers: number[] = [];
  for (let i = 1; i < count; i++) markers.push((duration * i) / count);
  return markers;
}

/** Dérive les sections (bornes en secondes) à partir des marqueurs et de la durée totale. */
export function slicesFromMarkers(markers: readonly number[], duration: number): SliceRange[] {
  const inner = markers.filter((m) => m > 0 && m < duration).sort((a, b) => a - b);
  const bounds = [0, ...inner, duration];
  const ranges: SliceRange[] = [];
  for (let i = 0; i < bounds.length - 1; i++) ranges.push({ index: i, start: bounds[i]!, end: bounds[i + 1]! });
  return ranges;
}

/** Ne dépend que de la lecture d'un canal — un `AudioBuffer` le satisfait, mais une maquette de test aussi. */
export interface PeakSource {
  getChannelData(channel: number): Float32Array;
}

/** Crêtes d'amplitude du premier canal, ré-échantillonnées sur `count` points (affichage de la forme d'onde). */
export function computePeaks(buffer: PeakSource, count: number): number[] {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / count));
  const peaks: number[] = [];
  for (let i = 0; i < count; i++) {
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
}

/**
 * Extrait une section `[startSeconds, endSeconds)` d'un `AudioBuffer` déjà décodé en un nouveau
 * tampon indépendant (copie des échantillons, pas une simple référence) — `ctx.createBuffer` plutôt
 * que le constructeur `AudioBuffer` direct, pour rester cohérent avec le reste du module et
 * testable avec le même contexte simulé que les instruments synthétiques.
 */
export function extractSlice(ctx: BaseAudioContext, buffer: AudioBuffer, startSeconds: number, endSeconds: number): AudioBuffer {
  const start = Math.max(0, Math.min(buffer.length, Math.floor(startSeconds * buffer.sampleRate)));
  const end = Math.max(start + 1, Math.min(buffer.length, Math.ceil(endSeconds * buffer.sampleRate)));
  const length = end - start;
  const slice = ctx.createBuffer(buffer.numberOfChannels, length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    slice.getChannelData(channel).set(buffer.getChannelData(channel).subarray(start, end));
  }
  return slice;
}
