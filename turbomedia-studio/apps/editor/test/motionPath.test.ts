import { describe, expect, it } from 'vitest';
import { decimatePoints, pointsToSmoothPath } from '../src/components/motionPath';

describe('decimatePoints', () => {
  it("garde tous les points d'un tracé déjà espacé", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 0 }];
    expect(decimatePoints(points)).toEqual(points);
  });

  it('retire les points trop proches du dernier point gardé, mais garde toujours le dernier point du tracé', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 0.5, y: 0 }, // à <2px du précédent : retiré
      { x: 1, y: 0 }, // toujours à <2px du premier point gardé : retiré
      { x: 10, y: 0 }, // assez loin : gardé
      { x: 10.2, y: 0 }, // dernier point réel du geste, trop proche pour être gardé par la règle de distance…
    ];
    const result = decimatePoints(points);
    expect(result[0]).toEqual({ x: 0, y: 0 });
    expect(result[result.length - 1]).toEqual({ x: 10.2, y: 0 }); // … mais jamais perdu : le tracé ne s'arrête pas court.
    expect(result.length).toBeLessThan(points.length);
  });

  it('laisse les tracés de 0, 1 ou 2 points inchangés', () => {
    expect(decimatePoints([])).toEqual([]);
    expect(decimatePoints([{ x: 1, y: 2 }])).toEqual([{ x: 1, y: 2 }]);
    expect(decimatePoints([{ x: 0, y: 0 }, { x: 0.1, y: 0 }])).toEqual([{ x: 0, y: 0 }, { x: 0.1, y: 0 }]);
  });
});

describe('pointsToSmoothPath', () => {
  it('produit un chemin SVG commençant par M au premier point', () => {
    const d = pointsToSmoothPath([{ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 50 }]);
    expect(d.startsWith('M0,0')).toBe(true);
    expect(d).toContain('C');
  });

  it('une ligne droite à deux points reste une ligne droite (points de contrôle alignés, même y)', () => {
    const d = pointsToSmoothPath([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
    // Les 4 points de la cubique (p0..p3) partagent tous y=0 : la courbe est une droite horizontale,
    // quels que soient les x des points de contrôle intermédiaires.
    expect(d).toBe('M0,0 C16.7,0 83.3,0 100,0');
  });

  it('un seul point donne un chemin ponctuel (pas de commande C)', () => {
    expect(pointsToSmoothPath([{ x: 5, y: 5 }])).toBe('M5,5');
  });

  it('un tracé vide donne un chemin vide', () => {
    expect(pointsToSmoothPath([])).toBe('');
  });

  it('passe exactement par chaque point gardé (les commandes C se terminent sur ces points)', () => {
    const points = [{ x: 0, y: 0 }, { x: 40, y: 20 }, { x: 80, y: -10 }, { x: 120, y: 0 }];
    const d = pointsToSmoothPath(points);
    for (const p of points.slice(1)) {
      expect(d).toContain(`${Math.round(p.x * 10) / 10},${Math.round(p.y * 10) / 10}`);
    }
  });
});
