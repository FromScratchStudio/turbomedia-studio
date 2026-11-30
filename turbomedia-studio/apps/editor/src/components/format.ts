/** 83250 → « 01:23.250 » */
export function formatTime(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const minutes = Math.floor(total / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

export const ASSET_ICONS = {
  image: '🖼',
  video: '🎬',
  audio: '🔊',
  html: '🌐',
  embed: '🔗',
  code: '🧩',
  text: '🅣',
  rough: '✏️',
  adjust: '🎛',
  panel: '▭',
} as const;
