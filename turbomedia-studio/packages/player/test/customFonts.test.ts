// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, type CustomFont, type Project } from '@turbomedia/core';
import { SceneRenderer } from '../src';

/**
 * jsdom n'implémente pas la Font Loading API (`document.fonts`/`FontFace`, voir le repli silencieux
 * dans `syncCustomFonts`) — on pose ici un polyfill minimal pour vérifier que le moteur appelle bien
 * cette API avec les bons arguments quand elle est disponible (comme dans un vrai navigateur).
 */
function stubFontFaceApi() {
  const added: { family: string; source: string }[] = [];
  class FakeFontFace {
    family: string;
    constructor(
      family: string,
      readonly source: string,
    ) {
      this.family = family;
    }
    load() {
      return Promise.resolve(this);
    }
  }
  const fonts = { add: vi.fn((face: FakeFontFace) => added.push({ family: face.family, source: face.source })) };
  vi.stubGlobal('FontFace', FakeFontFace);
  Object.defineProperty(document, 'fonts', { value: fonts, configurable: true });
  return { added, fonts };
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function buildProject(): { project: Project; font: CustomFont } {
  const project = createProject({ title: 'Démo', width: 800, height: 600 });
  const font: CustomFont = { id: 'f1', name: 'Ma police', fontFamily: 'tm-custom-f1', src: 'fonts/f1.ttf' };
  project.customFonts.push(font);
  return { project, font };
}

describe('SceneRenderer — polices importées (chargement à la demande)', () => {
  it('enregistre la police importée via la Font Loading API, résolue comme un asset', () => {
    const { added } = stubFontFaceApi();
    const { project, font } = buildProject();
    const resolveUrl = vi.fn((item: { src: string }) => `blob:${item.src}`);
    const renderer = new SceneRenderer(document.createElement('div'), { mode: 'editor', resolveUrl });
    renderer.setScene(project, project.sequences[0]!);

    expect(resolveUrl).toHaveBeenCalledWith(font);
    expect(added).toEqual([{ family: 'tm-custom-f1', source: 'url("blob:fonts/f1.ttf")' }]);
  });

  it("n'enregistre pas une police déjà chargée à nouveau (évite de redécoder à chaque séquence)", () => {
    const { fonts } = stubFontFaceApi();
    const { project } = buildProject();
    const renderer = new SceneRenderer(document.createElement('div'), { mode: 'editor', resolveUrl: (i) => `blob:${i.src}` });
    renderer.setScene(project, project.sequences[0]!);
    renderer.setScene(project, project.sequences[0]!); // ex. retour à la même séquence

    expect(fonts.add).toHaveBeenCalledTimes(1);
  });

  it('ne plante pas quand la Font Loading API est absente (ex. jsdom, vieux navigateur)', () => {
    const { project } = buildProject();
    const renderer = new SceneRenderer(document.createElement('div'), { mode: 'editor', resolveUrl: (i) => `blob:${i.src}` });
    expect(() => renderer.setScene(project, project.sequences[0]!)).not.toThrow();
  });

  it('sans police importée, la Font Loading API n\'est pas sollicitée', () => {
    const { fonts } = stubFontFaceApi();
    const project = createProject({ title: 'Démo', width: 800, height: 600 });
    const renderer = new SceneRenderer(document.createElement('div'), { mode: 'editor', resolveUrl: (i) => `blob:${i.src}` });
    renderer.setScene(project, project.sequences[0]!);
    expect(fonts.add).not.toHaveBeenCalled();
  });
});
