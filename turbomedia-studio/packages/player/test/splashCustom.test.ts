// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, createTextLayer, setProjectSplash, type Asset, type Project } from '@turbomedia/core';
import { Splash, SPLASH_MESSAGE, splashMessage, TurboMediaPlayer } from '../src';

afterEach(() => vi.unstubAllGlobals());

const message = (splash: Splash) => splash.el.querySelector('.tm-splash__message')?.textContent ?? null;
const logo = (splash: Splash) => splash.el.querySelector<HTMLElement>('.tm-splash__logo');

describe('Splash — contenu par défaut et personnalisé', () => {
  it('par défaut : logo HINOIA (masque) et phrase habituelle', () => {
    const splash = new Splash(document);
    expect(message(splash)).toBe(SPLASH_MESSAGE);
    expect(logo(splash)!.tagName).toBe('SPAN');
    expect(logo(splash)!.style.maskImage).toBe('');
  });

  it('phrase personnalisée ; vide ou blanche : aucune phrase', () => {
    expect(message(new Splash(document, { message: '  Un instant…  ' }))).toBe('Un instant…');
    expect(message(new Splash(document, { message: '' }))).toBeNull();
    expect(message(new Splash(document, { message: '   ' }))).toBeNull();
    expect(splashMessage(undefined)).toBe(SPLASH_MESSAGE);
  });

  it('logo personnalisé affiché tel quel (image)', () => {
    const el = logo(new Splash(document, { logoUrl: 'https://site.fr/mon logo.png' }))!;
    expect(el.tagName).toBe('IMG');
    expect(el.getAttribute('src')).toBe('https://site.fr/mon logo.png');
    expect(el.classList.contains('tm-splash__logo--image')).toBe(true);
  });

  it('logo personnalisé teinté : même masque que le logo HINOIA, avec son image', () => {
    const el = logo(new Splash(document, { logoUrl: 'blob:abc"d', logoTint: true }))!;
    expect(el.tagName).toBe('SPAN');
    expect(el.style.getPropertyValue('mask-image')).toContain('blob:abc');
    expect(el.style.getPropertyValue('mask-image')).toContain('abc\\"d'); // guillemet échappé : pas d'injection CSS
  });

  it('écran provisoire (bare) : ni logo ni phrase, seulement la barre', () => {
    const splash = new Splash(document, { bare: true });
    expect(logo(splash)).toBeNull();
    expect(message(splash)).toBeNull();
    expect(splash.el.querySelector('.tm-splash__track')).not.toBeNull();
  });
});

describe('TurboMediaPlayer — réglages du projet', () => {
  const asset: Asset = { id: 'logo', type: 'image', name: 'Logo', src: 'assets/logo.png' };
  function mount(project: Project) {
    project.sequences[0]!.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }));
    vi.stubGlobal('requestAnimationFrame', () => 1);
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    return new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false, resolveUrl: (a) => `https://cdn.test/${a.src}` });
  }
  const splashOf = (player: TurboMediaPlayer) => player.root.querySelector<HTMLElement>('.tm-splash')!;

  it('sans réglage : logo HINOIA et phrase par défaut', () => {
    const el = splashOf(mount(createProject({ title: 'Défaut' })));
    expect(el.querySelector('.tm-splash__message')!.textContent).toBe(SPLASH_MESSAGE);
    expect(el.querySelector('.tm-splash__logo')!.tagName).toBe('SPAN');
  });

  it('utilise le logo (URL résolue) et la phrase du projet', () => {
    const project = setProjectSplash({ ...createProject({ title: 'Perso' }), assets: [asset] }, { logoAssetId: 'logo', message: 'Bienvenue' });
    const el = splashOf(mount(project));
    expect(el.querySelector('.tm-splash__message')!.textContent).toBe('Bienvenue');
    expect(el.querySelector('.tm-splash__logo')!.getAttribute('src')).toBe('https://cdn.test/assets/logo.png');
  });

  it('phrase seule personnalisée : le logo reste celui de HINOIA (et inversement)', () => {
    const phraseOnly = splashOf(mount(setProjectSplash(createProject({ title: 'A' }), { message: 'Salut' })));
    expect(phraseOnly.querySelector('.tm-splash__logo')!.tagName).toBe('SPAN');
    const logoOnly = splashOf(mount(setProjectSplash({ ...createProject({ title: 'B' }), assets: [asset] }, { logoAssetId: 'logo' })));
    expect(logoOnly.querySelector('.tm-splash__message')!.textContent).toBe(SPLASH_MESSAGE);
  });
});
