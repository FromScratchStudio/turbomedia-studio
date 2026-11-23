import type { Easing } from './types';

/** Applique une courbe d'accélération à une progression `p` dans [0, 1]. */
export function applyEasing(ease: Easing, p: number): number {
  const x = Math.min(1, Math.max(0, p));
  switch (ease) {
    case 'linear':
      return x;
    case 'ease-in':
      return x * x * x;
    case 'ease-out':
      return 1 - (1 - x) ** 3;
    case 'ease-in-out':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
    case 'hold':
      return x >= 1 ? 1 : 0;
  }
}
