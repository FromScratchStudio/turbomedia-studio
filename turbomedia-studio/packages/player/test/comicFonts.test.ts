// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, createTextLayer, type Project } from '@turbomedia/core';
import { COMIC_FONTS, COMIC_FONTS_CSS, comicFontsCss, embeddedComicFonts, injectComicFonts } from '../src/comicFonts';
import { COMIC_FONT_FAMILIES, fontStackFamilies, isEmbeddedComicFont, PLAYER_CSS, TurboMediaPlayer, usedComicFamilies } from '../src';

function projectWithText(...stacks: string[]): Project {
  const project = createProject({ title: 'Polices', width: 800, height: 600 });
  for (const fontFamily of stacks) {
    const layer = createTextLayer(project.stage, { start: 0, end: 1000 });
    project.sequences[0]!.layers.push({ ...layer, text: { ...layer.text!, fontFamily } });
  }
  return project;
}

afterEach(() => {
  vi.restoreAllMocks();
  document.head.innerHTML = '';
});

describe('Catalogue de polices BD hors du bundle du player', () => {
  it('le player ne contient plus aucune donnée de police (seulement les noms)', () => {
    expect(PLAYER_CSS).not.toContain('@font-face');
    expect(PLAYER_CSS.length).toBeLessThan(20_000);
  });

  it('la liste de noms du player et le catalogue restent synchronisés', () => {
    expect([...COMIC_FONT_FAMILIES]).toEqual(COMIC_FONTS.map((f) => f.family));
  });

  it('comicFontsCss : seulement les familles demandées ; tout le catalogue sans argument', () => {
    const css = comicFontsCss(['Bangers', 'Caveat']);
    expect(css.match(/@font-face/g)).toHaveLength(2);
    expect(css).toContain("font-family:'Bangers'");
    expect(css).not.toContain("font-family:'Chewy'");
    expect(COMIC_FONTS_CSS.match(/@font-face/g)).toHaveLength(COMIC_FONTS.length);
  });

  it('injectComicFonts déclare le catalogue une seule fois', () => {
    injectComicFonts(document);
    injectComicFonts(document);
    expect(document.querySelectorAll('#turbomedia-comic-fonts')).toHaveLength(1);
  });
});

describe('Polices utilisées par un projet', () => {
  it('fontStackFamilies lit une pile CSS (guillemets simples/doubles)', () => {
    expect(fontStackFamilies(`'Bangers', "Comic Sans MS", sans-serif`)).toEqual(['Bangers', 'Comic Sans MS', 'sans-serif']);
  });

  it('usedComicFamilies : polices du catalogue des textes, sans doublon, ordre du catalogue', () => {
    const project = projectWithText("'Caveat', cursive", "'Bangers', Impact, sans-serif", 'Arial, sans-serif', "'Bangers', Impact");
    expect(usedComicFamilies(project)).toEqual(['Bangers', 'Caveat']);
  });

  it('embeddedComicFonts : polices en data:, identifiées comme intégrées (pas importées)', () => {
    const [font] = embeddedComicFonts(['Society']);
    expect(font!.fontFamily).toBe('Society');
    expect(font!.src.startsWith('data:font/ttf;base64,')).toBe(true);
    expect(isEmbeddedComicFont(font!)).toBe(true);
    expect(isEmbeddedComicFont({ id: 'f1' })).toBe(false);
  });
});

describe('TurboMediaPlayer — projet exporté sans ses polices BD', () => {
  const mount = (project: Project) => new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false });

  it('signale une fois en console les polices manquantes (projet à réexporter)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    mount(projectWithText("'Bangers', Impact"));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toContain('Bangers');
  });

  it('rien à signaler si le projet intègre ses polices, ou dans l’éditeur (catalogue déclaré)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const project = projectWithText("'Bangers', Impact");
    mount({ ...project, customFonts: embeddedComicFonts(['Bangers']) });
    injectComicFonts(document);
    mount(project);
    expect(warn).not.toHaveBeenCalled();
  });
});
