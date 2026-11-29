import { isExternalUrl, parseProject, stepStops, type Cover, type Project, type Sequence } from '@turbomedia/core';
import { SceneRenderer, type AssetUrlResolver } from './renderer';
import { injectPlayerStyles } from './styles';

export type PlaybackMode = 'step' | 'continuous';

export interface PlayerOptions {
  /** `step` (défaut) : la lecture s'arrête à chaque point d'arrêt. `continuous` : lecture d'une traite. */
  mode?: PlaybackMode;
  /** Séquence de départ (id ou index). */
  sequence?: string | number;
  controls?: boolean;
  /** Écran « lecture » initial : requis par les navigateurs pour autoriser le son. */
  startOverlay?: boolean;
  keyboard?: boolean;
  clickToAdvance?: boolean;
  loop?: boolean;
  /** Base de résolution des chemins d'assets relatifs (par défaut : URL du JSON ou du document). */
  baseUrl?: string;
  resolveUrl?: AssetUrlResolver;
}

export interface PlayerState {
  sequenceIndex: number;
  sequenceCount: number;
  time: number;
  duration: number;
  playing: boolean;
  step: number;
  stepCount: number;
}

export type PlayerEvent = 'play' | 'pause' | 'step' | 'sequencechange' | 'end' | 'timeupdate';
type Listener = (state: PlayerState) => void;

/** Tolérance (ms) pour considérer qu'on est « sur » un arrêt. */
const EPS = 1;

export class TurboMediaPlayer {
  readonly root: HTMLDivElement;
  private readonly viewport: HTMLDivElement;
  private readonly renderer: SceneRenderer;
  private readonly options: Required<Omit<PlayerOptions, 'sequence' | 'resolveUrl' | 'baseUrl'>>;
  private readonly listeners = new Map<PlayerEvent, Set<Listener>>();
  private readonly cleanups: (() => void)[] = [];
  private controls: { bar: HTMLDivElement; play: HTMLButtonElement; counter: HTMLSpanElement; progress: HTMLDivElement } | null = null;

  private seqIndex = 0;
  private time = 0;
  private playing = false;
  private started = false;
  private stops: number[] = [];
  private rafId = 0;
  private lastFrame = 0;
  private readonly resolveUrl: AssetUrlResolver;
  /** Overlay plein cadre de la couverture d'intro (voir `effectiveCover`), créé à la demande. */
  private coverEl: HTMLImageElement | null = null;
  /** Temps restant (ms) avant la fin de la tenue de la couverture d'intro ; 0 = pas en cours. */
  private coverRemaining = 0;
  /** Durée totale et fondus (ms) de la couverture en cours, pour calculer son opacité image par image. */
  private coverDuration = 0;
  private coverFadeIn = 0;
  private coverFadeOut = 0;

  /** Charge un projet depuis une URL de JSON, un objet déjà parsé ou un JSON brut, puis monte le player. */
  static async load(container: HTMLElement, source: string | unknown, options: PlayerOptions = {}): Promise<TurboMediaPlayer> {
    if (typeof source === 'string') {
      const url = new URL(source, document.baseURI).href;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`TurboMedia : impossible de charger ${url} (${response.status})`);
      return new TurboMediaPlayer(container, parseProject(await response.json()), { baseUrl: url, ...options });
    }
    return new TurboMediaPlayer(container, parseProject(source), options);
  }

  constructor(
    container: HTMLElement,
    private readonly project: Project,
    options: PlayerOptions = {},
  ) {
    const doc = container.ownerDocument;
    injectPlayerStyles(doc);
    this.options = {
      mode: options.mode ?? 'step',
      controls: options.controls ?? true,
      startOverlay: options.startOverlay ?? true,
      keyboard: options.keyboard ?? true,
      clickToAdvance: options.clickToAdvance ?? true,
      loop: options.loop ?? false,
    };
    const baseUrl = options.baseUrl ?? doc.baseURI;
    const resolveUrl = options.resolveUrl ?? ((asset) => (isExternalUrl(asset.src) ? asset.src : new URL(asset.src, baseUrl).href));
    this.resolveUrl = resolveUrl;

    this.root = doc.createElement('div');
    this.root.className = 'tm-player';
    this.root.tabIndex = 0;
    this.root.style.aspectRatio = `${project.stage.width} / ${project.stage.height}`;
    this.root.setAttribute('role', 'region');
    this.root.setAttribute('aria-label', project.title);

    this.viewport = doc.createElement('div');
    this.viewport.className = 'tm-viewport';
    this.root.appendChild(this.viewport);
    this.renderer = new SceneRenderer(this.viewport, { mode: 'player', resolveUrl });

    if (this.options.controls) this.buildControls();
    container.appendChild(this.root);
    this.bindEvents();

    this.goToSequence(this.resolveSequenceIndex(options.sequence), 0);
    if (this.options.startOverlay) this.buildStartOverlay();
    else this.start();
  }

  // ─── API publique ──────────────────────────────────────────────────────────

  get state(): PlayerState {
    const step = this.stops.filter((s) => s <= this.time + EPS).length;
    return {
      sequenceIndex: this.seqIndex,
      sequenceCount: this.project.sequences.length,
      time: this.time,
      duration: this.sequence.duration,
      playing: this.playing,
      step,
      stepCount: this.stops.length,
    };
  }

  on(event: PlayerEvent, listener: Listener): () => void {
    const set = this.listeners.get(event) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(event, set);
    return () => set.delete(listener);
  }

  play(): void {
    if (this.playing) return;
    if (this.atSequenceEnd() && !this.advanceSequence()) return;
    this.playing = true;
    this.lastFrame = performance.now();
    this.rafId = requestAnimationFrame(this.tick);
    this.emit('play');
  }

  pause(): void {
    if (!this.playing) return;
    this.playing = false;
    cancelAnimationFrame(this.rafId);
    this.draw();
    this.emit('pause');
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  /** Avance d'une étape : termine la transition en cours ou lance la suivante. */
  next(): void {
    if (!this.started) return this.start();
    if (this.coverRemaining > 0) return this.hideCover();
    if (this.playing) {
      const target = this.nextStop(this.time);
      if (target !== undefined) this.landOnStop(target);
      return;
    }
    this.play();
  }

  /** Revient à l'arrêt précédent (sans animation), éventuellement dans la séquence précédente. */
  prev(): void {
    this.pause();
    const previous = [0, ...this.stops].filter((s) => s < this.time - EPS).pop();
    if (previous !== undefined) return this.seek(previous);
    if (this.seqIndex > 0) {
      const target = this.seqIndex - 1;
      this.goToSequence(target, this.project.sequences[target]!.duration);
    }
  }

  seek(time: number): void {
    this.time = Math.min(this.sequence.duration, Math.max(0, time));
    this.draw();
    this.emit('timeupdate');
  }

  goToSequence(index: number, time = 0): void {
    const bounded = Math.min(this.project.sequences.length - 1, Math.max(0, index));
    this.seqIndex = bounded;
    this.stops = this.options.mode === 'continuous' ? [this.sequence.duration] : stepStops(this.sequence);
    this.renderer.setScene(this.project, this.sequence);
    this.layout();
    this.syncCover(time);
    this.seek(time);
    this.emit('sequencechange');
  }

  setMuted(muted: boolean): void {
    this.renderer.setMuted(muted);
  }

  toggleFullscreen(): void {
    const doc = this.root.ownerDocument;
    if (doc.fullscreenElement) void doc.exitFullscreen();
    else void this.root.requestFullscreen?.().catch(() => undefined);
  }

  destroy(): void {
    cancelAnimationFrame(this.rafId);
    this.playing = false;
    for (const cleanup of this.cleanups) cleanup();
    this.listeners.clear();
    this.renderer.destroy();
    this.root.remove();
  }

  // ─── Lecture ───────────────────────────────────────────────────────────────

  private get sequence(): Sequence {
    return this.project.sequences[this.seqIndex]!;
  }

  /** Couverture à utiliser comme intro de la séquence courante, le cas échéant (voir `Cover.useAsIntro`) :
   *  celle de la séquence si l'option est activée pour le projet, sinon celle du projet mais seulement
   *  pour la toute première séquence. */
  private effectiveCover(): Cover | undefined {
    if (this.project.sequenceCoversEnabled && this.sequence.cover?.useAsIntro) return this.sequence.cover;
    if (this.seqIndex === 0 && this.project.cover?.useAsIntro) return this.project.cover;
    return undefined;
  }

  /** N'affiche la couverture d'intro qu'en entrant au tout début de la séquence (pas en y revenant par la fin, ni en y sautant ailleurs). */
  private syncCover(time: number): void {
    const cover = time <= 0 ? this.effectiveCover() : undefined;
    const asset = cover && this.project.assets.find((a) => a.id === cover.assetId);
    if (asset && cover) {
      this.coverDuration = Math.max(1, cover.durationMs);
      this.coverFadeIn = Math.min(cover.fadeInMs, this.coverDuration);
      this.coverFadeOut = Math.min(cover.fadeOutMs, this.coverDuration);
      this.coverRemaining = this.coverDuration;
      this.showCover(asset);
    } else {
      this.coverRemaining = 0;
      this.hideCover();
    }
  }

  private showCover(asset: { src: string }): void {
    if (!this.coverEl) {
      this.coverEl = this.root.ownerDocument.createElement('img');
      this.coverEl.className = 'tm-cover';
      this.coverEl.alt = '';
      this.viewport.appendChild(this.coverEl);
    }
    const { width, height } = this.project.stage;
    Object.assign(this.coverEl.style, { width: `${width}px`, height: `${height}px` });
    this.coverEl.src = this.resolveUrl(asset);
    this.coverEl.hidden = false;
    this.updateCoverOpacity();
  }

  private hideCover(): void {
    this.coverRemaining = 0;
    if (this.coverEl) this.coverEl.hidden = true;
  }

  /** Opacité de la couverture à l'instant `elapsed` (ms) depuis son apparition : rampe de `coverFadeIn` à
   *  l'entrée, puis de `coverFadeOut` en sortie (les deux chevauchent `coverDuration`, sans l'allonger). */
  private coverOpacity(elapsed: number): number {
    if (this.coverFadeIn > 0 && elapsed < this.coverFadeIn) return elapsed / this.coverFadeIn;
    const fadeOutStart = this.coverDuration - this.coverFadeOut;
    if (this.coverFadeOut > 0 && elapsed > fadeOutStart) return Math.max(0, (this.coverDuration - elapsed) / this.coverFadeOut);
    return 1;
  }

  private updateCoverOpacity(): void {
    if (!this.coverEl) return;
    const elapsed = this.coverDuration - this.coverRemaining;
    this.coverEl.style.opacity = String(this.coverOpacity(elapsed));
  }

  private readonly tick = (now: number): void => {
    if (!this.playing) return;
    // L'horodatage rAF peut précéder le performance.now() pris au lancement : on borne à [0, 100] ms
    // (sinon le temps reculerait sous l'arrêt courant ; la borne haute évite un saut après un onglet masqué).
    const elapsed = Math.min(Math.max(0, now - this.lastFrame), 100);
    this.lastFrame = now;
    if (this.coverRemaining > 0) {
      this.coverRemaining -= elapsed;
      if (this.coverRemaining <= 0) this.hideCover();
      else this.updateCoverOpacity();
      this.rafId = requestAnimationFrame(this.tick);
      return;
    }
    const target = this.nextStop(this.time);
    const next = this.time + elapsed;
    if (target !== undefined && next >= target) {
      this.landOnStop(target);
      if (!this.playing) return;
    } else {
      this.time = next;
      this.draw();
      this.emit('timeupdate');
    }
    this.rafId = requestAnimationFrame(this.tick);
  };

  private landOnStop(stop: number): void {
    this.time = stop;
    this.draw();
    const isEnd = stop >= this.sequence.duration - EPS;
    if (isEnd && this.options.mode === 'continuous' && this.advanceSequence()) return;
    this.pause();
    this.emit(isEnd && this.isLastSequence() ? 'end' : 'step');
  }

  /** Passe à la séquence suivante (ou boucle). Renvoie `false` s'il n'y en a pas. */
  private advanceSequence(): boolean {
    if (!this.isLastSequence()) this.goToSequence(this.seqIndex + 1, 0);
    else if (this.options.loop) this.goToSequence(0, 0);
    else return false;
    return true;
  }

  private nextStop(t: number): number | undefined {
    return this.stops.find((s) => s > t + EPS);
  }

  private atSequenceEnd(): boolean {
    return this.time >= this.sequence.duration - EPS;
  }

  private isLastSequence(): boolean {
    return this.seqIndex >= this.project.sequences.length - 1;
  }

  private draw(): void {
    // À la fin exacte d'une séquence, on montre la dernière image plutôt qu'un écran vide.
    const renderTime = Math.min(this.time, this.sequence.duration - EPS);
    this.renderer.render(renderTime, this.playing);
    this.updateControls();
  }

  private start(): void {
    this.dismissStartOverlay();
    this.play();
  }

  private dismissStartOverlay(): void {
    this.started = true;
    this.root.querySelector('.tm-start')?.remove();
  }

  private resolveSequenceIndex(sequence: string | number | undefined): number {
    if (typeof sequence === 'number') return sequence;
    if (typeof sequence === 'string') {
      const byId = this.project.sequences.findIndex((s) => s.id === sequence);
      if (byId >= 0) return byId;
      const asIndex = Number(sequence);
      if (Number.isInteger(asIndex)) return asIndex;
    }
    return 0;
  }

  private emit(event: PlayerEvent): void {
    const listeners = this.listeners.get(event);
    if (!listeners || listeners.size === 0) return;
    const state = this.state;
    for (const listener of listeners) listener(state);
  }

  // ─── Mise en page & interface ──────────────────────────────────────────────

  private layout(): void {
    const { width, height } = this.project.stage;
    const box = this.root.getBoundingClientRect();
    if (box.width === 0 || box.height === 0) return;
    const scale = Math.min(box.width / width, box.height / height);
    const dx = (box.width - width * scale) / 2;
    const dy = (box.height - height * scale) / 2;
    this.viewport.style.transform = `translate(${dx}px, ${dy}px) scale(${scale})`;
  }

  private bindEvents(): void {
    const view = this.root.ownerDocument.defaultView;
    if (view && 'ResizeObserver' in view) {
      const observer = new view.ResizeObserver(() => this.layout());
      observer.observe(this.root);
      this.cleanups.push(() => observer.disconnect());
    }

    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (!this.options.clickToAdvance || target.closest('.tm-controls, .tm-start, .tm-layer--interactive')) return;
      this.next();
    };
    this.root.addEventListener('click', onClick);
    this.cleanups.push(() => this.root.removeEventListener('click', onClick));

    if (this.options.keyboard) {
      const onKey = (event: KeyboardEvent) => {
        const forward = ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'];
        const backward = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'];
        if (forward.includes(event.key)) this.next();
        else if (backward.includes(event.key)) this.prev();
        else if (event.key === 'f' || event.key === 'F') this.toggleFullscreen();
        else return;
        event.preventDefault();
      };
      this.root.addEventListener('keydown', onKey);
      this.cleanups.push(() => this.root.removeEventListener('keydown', onKey));
    }
  }

  private buildStartOverlay(): void {
    const doc = this.root.ownerDocument;
    const button = doc.createElement('button');
    button.className = 'tm-start';
    button.type = 'button';
    button.setAttribute('aria-label', 'Lancer la lecture');
    button.addEventListener('click', () => {
      this.root.focus();
      this.start();
    });
    this.root.appendChild(button);
  }

  private buildControls(): void {
    const doc = this.root.ownerDocument;
    const bar = doc.createElement('div');
    bar.className = 'tm-controls';
    const button = (label: string, title: string, action: () => void) => {
      const b = doc.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('click', () => {
        this.dismissStartOverlay();
        action();
      });
      bar.appendChild(b);
      return b;
    };
    button('⏮', 'Précédent', () => this.prev());
    const play = button('▶', 'Lecture / pause', () => this.toggle());
    button('⏭', 'Suivant', () => this.next());
    const counter = doc.createElement('span');
    counter.className = 'tm-counter';
    bar.appendChild(counter);
    button('⛶', 'Plein écran', () => this.toggleFullscreen());

    const progress = doc.createElement('div');
    progress.className = 'tm-progress';
    this.root.append(bar, progress);
    this.controls = { bar, play, counter, progress };
  }

  private updateControls(): void {
    if (!this.controls) return;
    const { step, stepCount, sequenceIndex, sequenceCount, time, duration } = this.state;
    this.controls.play.textContent = this.playing ? '⏸' : '▶';
    const seqLabel = sequenceCount > 1 ? ` · séquence ${sequenceIndex + 1}/${sequenceCount}` : '';
    this.controls.counter.textContent = `${step}/${stepCount}${seqLabel}`;
    this.controls.progress.style.width = `${(time / duration) * 100}%`;
  }
}
