// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { createLayerForAsset, createProject, type Asset } from '@turbomedia/core';
import { SceneRenderer } from '../src';

function buildProjectWithPath(d: string, progress: number) {
  const project = createProject({ title: 'Trajectoire', width: 800, height: 600 });
  const asset: Asset = { id: 'a1', type: 'image', name: 'point', src: 'point.png' };
  project.assets.push(asset);
  const sequence = project.sequences[0]!;
  sequence.duration = 1000;
  const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 1000 });
  layer.motionPath = { d };
  layer.props.progress = progress;
  sequence.layers.push(layer);
  return { project, sequence };
}

describe('SceneRenderer — trajectoire de mouvement', () => {
  it("retombe sur x/y normaux si l'environnement n'a pas la géométrie SVG (ex. jsdom)", () => {
    const { project, sequence } = buildProjectWithPath('M0,0 L100,100', 0.5);
    const layer = sequence.layers[0]!;
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    renderer.render(0, false);

    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.transform).toContain(`translate(${layer.props.x}px`);
  });

  it('suit le point à `progress` le long de la courbe quand la géométrie SVG est disponible', () => {
    // jsdom n'implémente pas getTotalLength/getPointAtLength (et n'expose même pas de constructeur
    // SVGPathElement dédié : ses éléments <path> sont de simples SVGElement) : on les fournit
    // nous-mêmes, comme le ferait un vrai navigateur, pour vérifier le câblage plutôt que le moteur
    // de géométrie SVG lui-même.
    const proto = SVGElement.prototype as unknown as Record<string, unknown>;
    const originalLength = proto['getTotalLength'];
    const originalPoint = proto['getPointAtLength'];
    proto['getTotalLength'] = function () {
      return 100;
    };
    proto['getPointAtLength'] = function (len: number) {
      return { x: len, y: len / 2 };
    };

    const { project, sequence } = buildProjectWithPath('M0,0 L100,50', 0.5);
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, sequence);
    renderer.render(0, false);

    const el = host.querySelector<HTMLElement>('.tm-layer--image')!;
    expect(el.style.transform).toContain('translate(50px, 25px');

    proto['getTotalLength'] = originalLength;
    proto['getPointAtLength'] = originalPoint;
  });

  afterEach(() => {
    delete (SVGElement.prototype as unknown as Record<string, unknown>)['getTotalLength'];
    delete (SVGElement.prototype as unknown as Record<string, unknown>)['getPointAtLength'];
  });
});
