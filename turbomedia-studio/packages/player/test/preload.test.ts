// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { addMarker, createLayerForAsset, createProject, createSequence, createTextLayer, defaultCover, type Asset, type Project } from '@turbomedia/core';
import { criticalAssets, criticalWindowEnd, ImagePreloader, SEQUENCE_LOAD_TIMEOUT_MS, TurboMediaPlayer } from '../src';

const image = (id: string): Asset => ({ id, type: 'image', name: id, src: `assets/${id}.png` });

/** Projet : séquence 1 avec un arrêt à 1000 ms, images `a` (0 ms) et `late` (1500 ms, après l'arrêt) ; séquence 2 avec `b`. */
function buildProject(): Project {
  const project = createProject({ title: 'Chargement', width: 800, height: 600 });
  project.assets.push(image('a'), image('late'), image('b'));
  const first = { ...project.sequences[0]!, duration: 3000 };
  first.layers.push(createLayerForAsset(project.assets[0]!, project.stage, { start: 0, end: 3000 }));
  first.layers.push(createLayerForAsset(project.assets[1]!, project.stage, { start: 1500, end: 3000 }));
  project.sequences[0] = addMarker(first, 1000).sequence;
  const second = { ...createSequence('Suite'), duration: 2000 };
  second.layers.push(createLayerForAsset(project.assets[2]!, project.stage, { start: 0, end: 2000 }));
  project.sequences.push(second);
  return project;
}

/** Images de préchargement créées par le player (les `<img>` du moteur, elles, portent un `alt`). */
let preloadImages: HTMLImageElement[] = [];
const preloadFor = (id: string) => preloadImages.filter((img) => img.src.endsWith(`/assets/${id}.png`) && !img.hasAttribute('alt'));
const fireLoad = (id: string) => preloadFor(id).forEach((img) => img.dispatchEvent(new Event('load')));
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  preloadImages = [];
  const create = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    const el = create(tag, options);
    if (tag === 'img') preloadImages.push(el as HTMLImageElement);
    return el;
  }) as typeof document.createElement);
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('criticalWindowEnd / criticalAssets', () => {
  it('pas à pas : jusqu’au premier arrêt ; continu : toute la séquence', () => {
    const sequence = buildProject().sequences[0]!;
    expect(criticalWindowEnd(sequence, 'step')).toBe(1000);
    expect(criticalWindowEnd(sequence, 'continuous')).toBe(3000);
  });

  it('ressources visibles avant la fin de la fenêtre, couverture en tête, sans doublon ni iframe/calque masqué', () => {
    const project = buildProject();
    const sequence = project.sequences[0]!;
    sequence.layers.push({ ...createLayerForAsset(project.assets[0]!, project.stage, { start: 200, end: 900 }) }); // doublon de `a`
    sequence.layers.push({ ...createLayerForAsset(project.assets[2]!, project.stage, { start: 0, end: 900 }), visible: false });
    project.assets.push({ id: 'page', type: 'html', name: 'page', src: 'page.html' });
    sequence.layers.push(createLayerForAsset(project.assets[3]!, project.stage, { start: 0, end: 900 }));
    const ids = criticalAssets(project, sequence, 1000, 'b').map((c) => c.asset.id);
    expect(ids).toEqual(['b', 'a']); // couverture d'abord ; `late` hors fenêtre ; html et calque masqué ignorés
  });
});

describe('ImagePreloader', () => {
  function fakeDoc() {
    const images: { src: string; onload?: () => void; onerror?: () => void; decoding?: string }[] = [];
    const doc = { createElement: () => (images.push({ src: '' }), images[images.length - 1]) } as unknown as Document;
    return { doc, images, loadAt: (i: number) => images[i]!.onload!(), failAt: (i: number) => images[i]!.onerror!() };
  }

  it('une URL n’est chargée qu’une fois ; concurrence limitée, servie par priorité', async () => {
    const { doc, images, loadAt } = fakeDoc();
    const preloader = new ImagePreloader(doc, 2);
    void preloader.load('u3', 30);
    void preloader.load('u1', 10);
    void preloader.load('u2', 20);
    void preloader.load('u1', 10); // doublon
    expect(images.map((i) => i.src)).toEqual(['u3', 'u1']); // 2 au plus ; u3 est parti avant d'être concurrencé
    loadAt(1);
    await flush();
    expect(images.map((i) => i.src)).toEqual(['u3', 'u1', 'u2']);
    expect(preloader.isSettled('u1')).toBe(true);
    expect(preloader.isSettled('u3')).toBe(false);
  });

  it('une image en erreur est « traitée » (rien de plus à attendre)', async () => {
    const { doc, failAt } = fakeDoc();
    const preloader = new ImagePreloader(doc);
    const done = preloader.load('cassée');
    failAt(0);
    await done;
    expect(preloader.isSettled('cassée')).toBe(true);
  });

  it('une image trop lente est abandonnée après le délai, sans bloquer', async () => {
    vi.useFakeTimers();
    const { doc } = fakeDoc();
    const preloader = new ImagePreloader(doc, 4, 500);
    const done = preloader.load('lente');
    await vi.advanceTimersByTimeAsync(500);
    await done;
    expect(preloader.isSettled('lente')).toBe(true);
  });
});

describe('TurboMediaPlayer — chargement de séquence et écran de chargement', () => {
  const splash = (player: TurboMediaPlayer) => player.root.querySelector<HTMLElement>('.tm-splash')!;
  const splashVisible = (player: TurboMediaPlayer) => !splash(player).classList.contains('tm-splash--done');

  it('attend les images du début avant de lancer la lecture, écran de chargement affiché', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false, splashMinMs: 0 });
    expect(player.loadingSequence).toBe(true);
    expect(splashVisible(player)).toBe(true);
    expect(player.state.playing).toBe(false);
    expect(preloadFor('late')).toHaveLength(0); // après le premier arrêt : pas attendue
    fireLoad('a');
    await flush();
    expect(player.loadingSequence).toBe(false);
    expect(splashVisible(player)).toBe(false);
    expect(player.state.playing).toBe(true);
  });

  it('la progression suit les ressources chargées', async () => {
    const project = buildProject();
    project.cover = { ...defaultCover('b'), useAsIntro: true };
    const player = new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false, splashMinMs: 0 });
    expect(splash(player).getAttribute('aria-valuenow')).toBe('0');
    fireLoad('b');
    await flush();
    expect(splash(player).getAttribute('aria-valuenow')).toBe('50');
    expect(player.state.playing).toBe(false);
  });

  it('sans ressource à attendre : aucun écran, lecture immédiate (synchrone)', () => {
    const project = createProject({ title: 'Texte', width: 800, height: 600 });
    project.sequences[0]!.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }));
    const player = new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false, splashMinMs: 0 });
    expect(player.loadingSequence).toBe(false);
    expect(splashVisible(player)).toBe(false);
    expect(player.state.playing).toBe(true);
  });

  it('avec l’écran « lecture » : prêt ne lance pas la lecture tout seul', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { splashMinMs: 0 });
    fireLoad('a');
    await flush();
    expect(player.state.playing).toBe(false);
    expect(player.root.querySelector('.tm-start')).not.toBeNull();
  });

  it('un clic pendant le chargement est mémorisé : la lecture part dès que c’est prêt', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { splashMinMs: 0 });
    player.next();
    expect(player.state.playing).toBe(false);
    fireLoad('a');
    await flush();
    expect(player.state.playing).toBe(true);
    expect(player.root.querySelector('.tm-start')).toBeNull();
  });

  it('ne reste jamais bloqué : affiche la séquence après le délai maximal', async () => {
    vi.useFakeTimers();
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false, splashMinMs: 0 });
    await vi.advanceTimersByTimeAsync(SEQUENCE_LOAD_TIMEOUT_MS);
    expect(player.loadingSequence).toBe(false);
    expect(player.state.playing).toBe(true);
  });

  it('prête, précharge la séquence suivante ; y aller est alors immédiat', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false, splashMinMs: 0 });
    fireLoad('a');
    await flush();
    expect(preloadFor('b').length).toBeGreaterThan(0);
    fireLoad('b');
    await flush();
    player.goToSequence(1);
    expect(player.loadingSequence).toBe(false);
  });

  it('détruit pendant le chargement : rien ne repart ensuite', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false, splashMinMs: 0 });
    player.destroy();
    fireLoad('a');
    await flush();
    expect(player.state.playing).toBe(false);
  });

  it('preload: false — affichage immédiat, sans écran de chargement', () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false, splashMinMs: 0, preload: false });
    expect(player.root.querySelector('.tm-splash')).toBeNull();
    expect(player.state.playing).toBe(true);
  });
});

describe('TurboMediaPlayer.load — écran provisoire pendant le téléchargement du projet', () => {
  it('occupe la place du player pendant le fetch, puis lui cède la main', async () => {
    let respond!: (value: unknown) => void;
    vi.stubGlobal('fetch', () => new Promise((resolve) => (respond = resolve)));
    const container = document.createElement('div');
    const project = createProject({ title: 'Distant', width: 800, height: 600 });
    const loading = TurboMediaPlayer.load(container, 'projet.json', { theme: 'light' });
    const placeholder = container.querySelector('.tm-player--placeholder');
    expect(placeholder?.classList.contains('tm-player--light')).toBe(true);
    expect(placeholder?.querySelector('.tm-splash--indeterminate')).not.toBeNull();
    respond({ ok: true, json: async () => JSON.parse(JSON.stringify(project)) });
    const player = await loading;
    expect(container.querySelector('.tm-player--placeholder')).toBeNull();
    expect(container.querySelectorAll('.tm-player')).toHaveLength(1);
    player.destroy();
  });

  it('retiré aussi en cas d’erreur de chargement', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 404 }));
    const container = document.createElement('div');
    await expect(TurboMediaPlayer.load(container, 'absent.json')).rejects.toThrow('404');
    expect(container.children).toHaveLength(0);
  });
});

describe('TurboMediaPlayer — lecture continue vers une séquence pas encore chargée', () => {
  it('suspend la lecture pendant le chargement, puis la reprend', async () => {
    const project = buildProject();
    const player = new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false, splashMinMs: 0, mode: 'continuous' });
    fireLoad('a');
    fireLoad('late');
    await flush();
    expect(player.state.playing).toBe(true);
    // Préchargement de « b » volontairement laissé en suspens : on enchaîne avant qu'il n'arrive.
    player.goToSequence(1);
    expect(player.loadingSequence).toBe(true);
    expect(player.state.playing).toBe(false);
    fireLoad('b');
    await flush();
    expect(player.loadingSequence).toBe(false);
    expect(player.state.playing).toBe(true);
  });
});

describe('Écran de chargement — message', () => {
  it('affiche la phrase sous la barre de progression', () => {
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false, splashMinMs: 0 });
    const content = player.root.querySelector('.tm-splash__content')!;
    const track = content.querySelector('.tm-splash__track')!;
    const message = content.querySelector('.tm-splash__message')!;
    expect(message.textContent).toBe('Le temps est précieux. Si tu as quelque chose d’important ou de mieux à faire, fais-le maintenant.');
    expect(track.nextElementSibling).toBe(message);
  });
});

describe('Écran de chargement — durée minimale à l’ouverture', () => {
  const splashHidden = (player: TurboMediaPlayer) => player.root.querySelector('.tm-splash')!.classList.contains('tm-splash--done');
  const textOnly = () => {
    const project = createProject({ title: 'Texte', width: 800, height: 600 });
    project.sequences[0]!.layers.push(createTextLayer(project.stage, { start: 0, end: 1000 }));
    return project;
  };

  it('reste affiché 2 s même sans rien à charger, puis lance la lecture', async () => {
    vi.useFakeTimers();
    const player = new TurboMediaPlayer(document.createElement('div'), textOnly(), { startOverlay: false });
    expect(splashHidden(player)).toBe(false);
    expect(player.state.playing).toBe(false);
    await vi.advanceTimersByTimeAsync(1900);
    expect(splashHidden(player)).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(splashHidden(player)).toBe(true);
    expect(player.state.playing).toBe(true);
  });

  it('la barre se remplit avec le temps (jamais pleine avant la fin)', async () => {
    vi.useFakeTimers();
    vi.spyOn(performance, 'now').mockImplementation(() => Date.now()); // les faux minuteurs simulent Date, pas performance
    const player = new TurboMediaPlayer(document.createElement('div'), textOnly(), { startOverlay: false });
    const value = () => Number(player.root.querySelector('.tm-splash')!.getAttribute('aria-valuenow'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(value()).toBeGreaterThanOrEqual(40);
    expect(value()).toBeLessThan(100);
  });

  it('attend aussi les ressources si elles dépassent 2 s', async () => {
    vi.useFakeTimers();
    const player = new TurboMediaPlayer(document.createElement('div'), buildProject(), { startOverlay: false });
    await vi.advanceTimersByTimeAsync(3000);
    expect(splashHidden(player)).toBe(false);
    fireLoad('a');
    await vi.advanceTimersByTimeAsync(0);
    expect(splashHidden(player)).toBe(true);
  });

  it('ne concerne que l’ouverture : passer à la séquence suivante n’impose aucun délai', async () => {
    vi.useFakeTimers();
    const project = textOnly();
    project.sequences.push({ ...createSequence('Suite'), duration: 1000 });
    const player = new TurboMediaPlayer(document.createElement('div'), project, { startOverlay: false });
    await vi.advanceTimersByTimeAsync(2000);
    player.goToSequence(1);
    expect(player.loadingSequence).toBe(false);
  });
});

describe('Préchargement des sons de la séquence suivante', () => {
  const sound: Asset = { id: 's', type: 'audio', name: 'musique', src: 'assets/s.mp3' };
  const clip: Asset = { id: 'c', type: 'video', name: 'clip', src: 'assets/c.mp4' };

  /** Séquence 1 : texte seul ; séquence 2 : un son (début) et une vidéo qui n'apparaît qu'après le premier arrêt. */
  function twoSequences(): Project {
    const project = createProject({ title: 'Sons', width: 800, height: 600 });
    project.assets.push(sound, clip);
    project.sequences[0] = { ...project.sequences[0]!, duration: 2000, layers: [createTextLayer(project.stage, { start: 0, end: 2000 })] };
    const second = { ...createSequence('Suite'), duration: 4000 };
    second.layers.push(createLayerForAsset(sound, project.stage, { start: 0, end: 4000 }));
    second.layers.push(createLayerForAsset(clip, project.stage, { start: 3000, end: 4000 }));
    project.sequences.push(addMarker(second, 1000).sequence);
    return project;
  }

  const created: HTMLMediaElement[] = [];
  beforeEach(() => {
    created.length = 0;
    const create = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const el = create(tag, options);
      if (tag === 'audio' || tag === 'video') created.push(el as HTMLMediaElement);
      return el;
    }) as typeof document.createElement);
    vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  });

  it('précharge le début de la séquence suivante (muet), une fois la séquence courante prête', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), twoSequences(), { startOverlay: false, splashMinMs: 0 });
    await flush();
    const warmed = created.filter((m) => m.src.endsWith('/assets/s.mp3'));
    expect(warmed).toHaveLength(1); // seulement le préchauffage : le moteur ne crée que les calques de la séquence affichée
    expect(warmed[0]!.muted && warmed[0]!.preload === 'auto').toBe(true);
    expect(created.some((m) => m.src.endsWith('/assets/c.mp4') && m.muted)).toBe(false); // après le 1er arrêt : pas attendu
    player.destroy();
  });

  it('arrivée dans la séquence suivante : son déjà préchauffé, mais l’écran attend quand même l’élément du moteur', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), twoSequences(), { startOverlay: false, splashMinMs: 0 });
    await flush();
    player.goToSequence(1);
    expect(player.loadingSequence).toBe(true); // jsdom ne charge rien : l'élément du moteur n'est pas « prêt »
    player.destroy();
  });

  it('relâche le préchauffage quand on quitte la séquence suivante', async () => {
    const player = new TurboMediaPlayer(document.createElement('div'), twoSequences(), { startOverlay: false, splashMinMs: 0 });
    await flush();
    const warm = created.find((m) => m.src.endsWith('/assets/s.mp3') && m.muted)!;
    expect(warm).toBeDefined();
    player.destroy();
    expect(warm.getAttribute('src')).toBeNull();
  });
});
