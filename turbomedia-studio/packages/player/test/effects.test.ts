import { describe, expect, it } from 'vitest';
import { blinkMultiplier, nativeGradeFilterParts, shakeOffset } from '../src';

describe('shakeOffset', () => {
  it('intensité nulle : aucun décalage', () => {
    expect(shakeOffset('layer-1', 1234, 0, 8)).toEqual({ dx: 0, dy: 0, dr: 0 });
  });

  it('vitesse nulle : aucun décalage (division par zéro évitée)', () => {
    expect(shakeOffset('layer-1', 1234, 10, 0)).toEqual({ dx: 0, dy: 0, dr: 0 });
  });

  it('reste borné par l\'intensité demandée', () => {
    for (let t = 0; t < 5000; t += 37) {
      const { dx, dy } = shakeOffset('layer-1', t, 20, 10);
      expect(Math.abs(dx)).toBeLessThanOrEqual(20);
      expect(Math.abs(dy)).toBeLessThanOrEqual(20);
    }
  });

  it('déterministe : même graine et même instant → même décalage', () => {
    const a = shakeOffset('layer-1', 777, 15, 6);
    const b = shakeOffset('layer-1', 777, 15, 6);
    expect(a).toEqual(b);
  });

  it('deux calques (graines différentes) ne tremblent pas à l\'identique', () => {
    const a = shakeOffset('layer-1', 500, 15, 6);
    const b = shakeOffset('layer-2', 500, 15, 6);
    expect(a).not.toEqual(b);
  });

  it('continu dans le temps : un petit pas de temps ne produit pas un grand saut', () => {
    const a = shakeOffset('layer-1', 1000, 10, 8);
    const b = shakeOffset('layer-1', 1001, 10, 8);
    expect(Math.hypot(b.dx - a.dx, b.dy - a.dy)).toBeLessThan(1);
  });
});

describe('blinkMultiplier', () => {
  it('intensité nulle : toujours visible', () => {
    expect(blinkMultiplier('layer-1', 999, 0, 500, 0)).toBe(1);
  });

  it('vitesse nulle : toujours visible (division par zéro évitée)', () => {
    expect(blinkMultiplier('layer-1', 999, 1, 0, 0)).toBe(1);
  });

  it('motif régulier (chaos=0) : visible la première moitié du cycle, atténué la seconde', () => {
    expect(blinkMultiplier('layer-1', 100, 1, 1000, 0)).toBe(1); // phase 0.1 < 0.5
    expect(blinkMultiplier('layer-1', 600, 1, 1000, 0)).toBe(0); // phase 0.6 >= 0.5, amount=1 → 0
  });

  it('intensité partielle : la phase « arrêt » ne descend qu\'à `1 - amount`, jamais la phase « marche »', () => {
    expect(blinkMultiplier('layer-1', 100, 0.3, 1000, 0)).toBe(1);
    expect(blinkMultiplier('layer-1', 600, 0.3, 1000, 0)).toBeCloseTo(0.7, 5);
  });

  it('se répète périodiquement (même phase à un cycle d\'écart)', () => {
    const a = blinkMultiplier('layer-1', 123, 1, 400, 0);
    const b = blinkMultiplier('layer-1', 123 + 400, 1, 400, 0);
    expect(a).toBe(b);
  });

  it('irrégularité maximale : le motif n\'est plus un simple 50/50 (dépend du cycle, pas seulement de la phase)', () => {
    // Avec chaos=1, le seuil marche/arrêt de chaque cycle est un tirage différent — pas un simple miroir du cycle précédent.
    const perCycle = [0, 1, 2, 3, 4, 5].map((cycle) => blinkMultiplier('layer-1', cycle * 1000 + 500, 1, 1000, 1));
    expect(new Set(perCycle).size).toBeGreaterThan(1);
  });
});

describe('nativeGradeFilterParts', () => {
  it('valeurs neutres : aucune fonction de filtre', () => {
    expect(nativeGradeFilterParts(0, 1, 1, 0)).toEqual([]);
  });

  it('une valeur non neutre ajoute sa seule fonction, dans l\'ordre teinte/saturation/contraste/exposition', () => {
    expect(nativeGradeFilterParts(30, 1.5, 1.2, 1)).toEqual(['hue-rotate(30deg)', 'saturate(1.5)', 'contrast(1.2)', 'brightness(2)']);
  });

  it('exposition : un palier (IL) multiplie par une puissance de deux (vraie logique photographique)', () => {
    expect(nativeGradeFilterParts(0, 1, 1, 1)).toEqual(['brightness(2)']);
    expect(nativeGradeFilterParts(0, 1, 1, -1)).toEqual(['brightness(0.5)']);
  });
});
