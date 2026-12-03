// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMarker, createLayerForAsset, createProject, createSequence, createTextLayer, defaultCover, type Asset, type Project } from '@turbomedia/core';
import { SceneRenderer, TurboMediaPlayer } from '../src';

/** rAF piloté à la main : `advance(ms)` exécute une image après `ms` millisecondes. */
function installFakeRaf() {
  let now = 0;
  let queue: FrameRequestCallback[] = [];
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (queue.push(cb), queue.length));
  vi.stubGlobal('cancelAnimationFrame', () => (queue = []));
  return {
    advance(ms: number) {
      now += ms;
      const callbacks = queue;
      queue = [];
      for (const cb of callbacks) cb(now);
    },
  };
}

function buildProject(): Project {
  const project = createProject({ title: 'Démo', width: 800, height: 600 });
  const sequence = project.sequences[0]!;
  sequence.duration = 3000;
  const layer = createTextLayer(project.stage, { start: 0, end: 3000 });
  layer.tracks = { x: [{ t: 0, v: 0, ease: 'linear' }, { t: 1000, v: 100, ease: 'linear' }] };
  sequence.layers.push(layer);
  project.sequences[0] = addMarker(sequence, 1000).sequence;
  return project;
}

describe('SceneRenderer', () => {
  it('crée les éléments et applique l\'état interpolé', () => {
    const project = buildProject();
    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => '' });
    renderer.setScene(project, project.sequences[0]!);
    renderer.render(500, false);
    const el = host.querySelector<HTMLElement>('.tm-layer--text')!;
    expect(el.textContent).toBe('Texte');
    expect(el.style.transform).toContain('translate(50px');
    expect(el.style.pointerEvents).toBe('none');

    renderer.setScene(project, { ...project.sequences[0]!, layers: [] });
    expect(host.querySelector('.tm-layer')).toBeNull();
  });

  it('rend un asset « code » via `srcdoc` plutôt que `src` (évite l\'origine opaque d\'une data: URI, ex. Erreur 153 YouTube)', () => {
    const project = createProject({ title: 'Code', width: 800, height: 600 });
    const html = '<iframe src="https://www.youtube.com/embed/abc"></iframe>';
    const asset: Asset = { id: 'a1', type: 'code', name: 'Vidéo', src: `data:text/html;charset=utf-8,${encodeURIComponent(html)}`, width: 1280, height: 720 };
    project.assets.push(asset);
    const sequence = project.sequences[0]!;
    sequence.duration = 2000;
    sequence.layers.push(createLayerForAsset(asset, project.stage, { start: 0, end: 2000 }));

    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: (a) => a.src });
    renderer.setScene(project, sequence);
    renderer.render(0, false);

    const frame = host.querySelector<HTMLIFrameElement>('.tm-layer--code')!;
    expect(frame.srcdoc).toContain(html);
    expect(frame.srcdoc).toContain('width: 100% !important'); // étire l'iframe collée (taille fixe dans le code YouTube) au calque
    expect(frame.getAttribute('src')).toBeNull();
  });

  it('applique volume/muet sur l\'élément natif quand Web Audio est indisponible (ex. jsdom)', () => {
    const project = createProject({ title: 'Audio', width: 800, height: 600 });
    const asset: Asset = { id: 'a1', type: 'audio', name: 'son', src: 'audio.mp3' };
    project.assets.push(asset);
    const sequence = project.sequences[0]!;
    sequence.duration = 2000;
    const layer = createLayerForAsset(asset, project.stage, { start: 0, end: 2000 });
    layer.muted = true;
    layer.props.volume = 0.5;
    sequence.layers.push(layer);

    const host = document.createElement('div');
    const renderer = new SceneRenderer(host, { mode: 'editor', resolveUrl: () => 'audio.mp3' });
    renderer.setScene(project, sequence);
    renderer.render(0, false);

    const media = host.querySelector<HTMLAudioElement>('.tm-layer--audio')!;
    expect(media.muted).toBe(true);
    expect(media.volume).toBeCloseTo(0.5);

    layer.muted = false;
    renderer.setScene(project, sequence);
    renderer.render(0, false);
    expect(media.muted).toBe(false);

    renderer.setMuted(true);
    expect(media.muted).toBe(true);
  });
});

describe('TurboMediaPlayer (mode pas-à-pas)', () => {
  let raf: ReturnType<typeof installFakeRaf>;
  beforeEach(() => (raf = installFakeRaf()));
  afterEach(() => vi.unstubAllGlobals());

  it('s\'arrête à chaque point d\'arrêt puis à la fin', () => {
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProject(), { startOverlay: false, splashMinMs: 0 });
    const steps: number[] = [];
    player.on('step', (s) => steps.push(s.time));
    const ended = vi.fn();
    player.on('end', ended);

    for (let i = 0; i < 20; i++) raf.advance(100);
    expect(player.state.time).toBe(1000);
    expect(player.state.playing).toBe(false);
    expect(steps).toEqual([1000]);

    player.next();
    raf.advance(100);
    player.next(); // pendant la transition : saute directement à l'arrêt suivant
    expect(player.state.time).toBe(3000);
    expect(ended).toHaveBeenCalledOnce();

    player.prev();
    expect(player.state.time).toBe(1000);
    player.destroy();
    expect(container.children).toHaveLength(0);
  });

  it('ne saute pas un arrêt quand une image tombe à moins d\'1 ms avant lui (puis s\'arrête à la fin)', () => {
    // Régression : une image à 999,5 ms faisait sauter l'arrêt de 1000 ms (tolérance de 1 ms), puis la
    // lecture dépassait la fin de la séquence sans jamais s'arrêter.
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProject(), { startOverlay: false, splashMinMs: 0 });
    for (let i = 0; i < 9; i++) raf.advance(100); // un pas est borné à 100 ms
    raf.advance(99.5);
    expect(player.state.time).toBe(999.5);
    raf.advance(16);
    expect(player.state.time).toBe(1000);
    expect(player.state.playing).toBe(false);
    player.next();
    raf.advance(16);
    for (let i = 0; i < 40; i++) raf.advance(49.99); // atterrissages fractionnaires jusqu'à la fin
    expect(player.state.time).toBe(3000);
    expect(player.state.playing).toBe(false);
    player.destroy();
  });

  it('ne recule pas si l\'horodatage rAF précède le lancement', () => {
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProject(), { startOverlay: false, splashMinMs: 0 });
    for (let i = 0; i < 20; i++) raf.advance(100);
    expect(player.state.time).toBe(1000);
    player.next();
    raf.advance(-5); // image datée d'avant play()
    raf.advance(16);
    expect(player.state.playing).toBe(true);
    expect(player.state.time).toBeGreaterThan(1000);
  });

  it('attend un clic quand l\'écran de lancement est actif', () => {
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProject(), { splashMinMs: 0 });
    raf.advance(500);
    expect(player.state.playing).toBe(false);
    container.querySelector<HTMLButtonElement>('.tm-start')!.click();
    expect(player.state.playing).toBe(true);
  });
});

describe('TurboMediaPlayer — couverture d’intro', () => {
  let raf: ReturnType<typeof installFakeRaf>;
  beforeEach(() => (raf = installFakeRaf()));
  afterEach(() => vi.unstubAllGlobals());

  function buildProjectWithCover(cover: Partial<ReturnType<typeof defaultCover>> = {}): Project {
    const project = buildProject();
    const asset: Asset = { id: 'cov', type: 'image', name: 'Couverture', src: 'cover.png' };
    project.assets.push(asset);
    project.cover = { ...defaultCover('cov'), useAsIntro: true, ...cover };
    return project;
  }

  // `preload: false` : ces tests portent sur l'intro, pas sur le chargement (jsdom ne charge jamais d'image ;
  // l'attente de chargement est testée à part, dans preload.test.ts).
  it('affiche la couverture 1 s avant de lancer la lecture de la première séquence', () => {
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProjectWithCover(), { startOverlay: false, splashMinMs: 0, preload: false });
    const coverEl = container.querySelector<HTMLImageElement>('.tm-cover')!;
    expect(coverEl.hidden).toBe(false);
    expect(coverEl.src).toContain('cover.png');
    expect(player.state.time).toBe(0);

    for (let i = 0; i < 5; i++) raf.advance(100); // 500 ms (chaque image est bornée à 100 ms, voir `tick`)
    expect(coverEl.hidden).toBe(false);
    expect(player.state.time).toBe(0); // la lecture de la séquence n'a pas encore commencé

    for (let i = 0; i < 6; i++) raf.advance(100); // dépasse la seconde de tenue (1100 ms au total)
    expect(coverEl.hidden).toBe(true);
    expect(player.state.time).toBeGreaterThan(0);
  });

  it('un clic (next) pendant la couverture la passe immédiatement, sans avancer dans la séquence', () => {
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProjectWithCover(), { startOverlay: false, splashMinMs: 0, preload: false });
    player.next();
    expect(container.querySelector<HTMLImageElement>('.tm-cover')!.hidden).toBe(true);
    expect(player.state.time).toBe(0);
  });

  it('ignore la couverture si `useAsIntro` est désactivé', () => {
    const project = buildProjectWithCover();
    project.cover!.useAsIntro = false;
    const container = document.createElement('div');
    new TurboMediaPlayer(container, project, { startOverlay: false, splashMinMs: 0 });
    expect(container.querySelector('.tm-cover')).toBeNull();
  });

  it('la couverture du projet ne s\'applique qu\'à la toute première séquence', () => {
    const project = buildProjectWithCover();
    project.sequences.push(createSequence('Séquence 2', 2000));
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, project, { startOverlay: false, splashMinMs: 0, mode: 'continuous' });
    player.goToSequence(1, 0);
    expect(container.querySelector<HTMLImageElement>('.tm-cover')!.hidden).toBe(true);
  });

  it('une couverture de séquence reste sans effet tant que `sequenceCoversEnabled` est désactivé', () => {
    const project = buildProject();
    const cover: Asset = { id: 'cov', type: 'image', name: 'Couverture', src: 'cover.png' };
    project.assets.push(cover);
    project.sequences[0]!.cover = { ...defaultCover('cov'), useAsIntro: true };
    project.sequenceCoversEnabled = false;
    const container = document.createElement('div');
    new TurboMediaPlayer(container, project, { startOverlay: false, splashMinMs: 0 });
    expect(container.querySelector('.tm-cover')).toBeNull();
  });

  it('respecte une durée d\'intro personnalisée', () => {
    const container = document.createElement('div');
    const player = new TurboMediaPlayer(container, buildProjectWithCover({ durationMs: 2000 }), { startOverlay: false, splashMinMs: 0, preload: false });
    const coverEl = container.querySelector<HTMLImageElement>('.tm-cover')!;

    for (let i = 0; i < 11; i++) raf.advance(100); // 1100 ms : aurait suffi pour l'ancienne durée fixe (1 s)
    expect(coverEl.hidden).toBe(false);
    expect(player.state.time).toBe(0);

    for (let i = 0; i < 10; i++) raf.advance(100); // 2100 ms au total : dépasse les 2 s configurées
    expect(coverEl.hidden).toBe(true);
    expect(player.state.time).toBeGreaterThan(0);
  });

  it('applique un fondu d\'entrée et de sortie à l\'opacité de la couverture', () => {
    const container = document.createElement('div');
    new TurboMediaPlayer(container, buildProjectWithCover({ durationMs: 1000, fadeInMs: 200, fadeOutMs: 200 }), { startOverlay: false, splashMinMs: 0, preload: false });
    const coverEl = container.querySelector<HTMLImageElement>('.tm-cover')!;
    expect(coverEl.style.opacity).toBe('0'); // tout début du fondu d'entrée

    raf.advance(100); // 100 ms : à mi-fondu d'entrée (200 ms)
    expect(Number(coverEl.style.opacity)).toBeCloseTo(0.5, 1);

    for (let i = 0; i < 7; i++) raf.advance(100); // 800 ms au total : début du fondu de sortie
    expect(Number(coverEl.style.opacity)).toBeCloseTo(1, 1);

    raf.advance(100); // 900 ms : mi-fondu de sortie
    expect(Number(coverEl.style.opacity)).toBeCloseTo(0.5, 1);
  });

  it('borne les fondus demandés à la durée totale de l\'intro', () => {
    const container = document.createElement('div');
    new TurboMediaPlayer(container, buildProjectWithCover({ durationMs: 500, fadeInMs: 5000, fadeOutMs: 5000 }), { startOverlay: false, splashMinMs: 0, preload: false });
    const coverEl = container.querySelector<HTMLImageElement>('.tm-cover')!;
    // Fondu d'entrée borné à 500 ms (la durée totale) : opacité 0 au tout début, jamais de division explosive.
    expect(coverEl.style.opacity).toBe('0');
    raf.advance(100);
    expect(Number(coverEl.style.opacity)).toBeGreaterThan(0);
    expect(Number(coverEl.style.opacity)).toBeLessThan(1);
  });
});
