export interface ClockSnapshot {
  time: number;
  playing: boolean;
}

type Listener = () => void;

/**
 * Tête de lecture de l'éditeur. Séparée du magasin principal : elle change à chaque image
 * pendant la lecture et ne doit pas faire re-rendre toute l'interface.
 */
export class PlaybackClock {
  private snapshot: ClockSnapshot = { time: 0, playing: false };
  private readonly listeners = new Set<Listener>();
  private rafId = 0;
  private lastFrame = 0;
  private duration = 0;

  readonly getSnapshot = (): ClockSnapshot => this.snapshot;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  get time(): number {
    return this.snapshot.time;
  }

  get playing(): boolean {
    return this.snapshot.playing;
  }

  setDuration(duration: number): void {
    this.duration = duration;
    if (this.snapshot.time > duration) this.seek(duration);
  }

  seek(time: number): void {
    const bounded = Math.round(Math.min(this.duration, Math.max(0, time)));
    if (bounded !== this.snapshot.time) this.emit({ ...this.snapshot, time: bounded });
  }

  play(): void {
    if (this.snapshot.playing) return;
    if (this.snapshot.time >= this.duration) this.snapshot = { ...this.snapshot, time: 0 };
    this.lastFrame = performance.now();
    this.emit({ ...this.snapshot, playing: true });
    this.rafId = requestAnimationFrame(this.tick);
  }

  pause(): void {
    if (!this.snapshot.playing) return;
    cancelAnimationFrame(this.rafId);
    this.emit({ ...this.snapshot, playing: false });
  }

  toggle(): void {
    if (this.snapshot.playing) this.pause();
    else this.play();
  }

  dispose(): void {
    cancelAnimationFrame(this.rafId);
    this.listeners.clear();
  }

  private readonly tick = (now: number): void => {
    const elapsed = Math.min(100, Math.max(0, now - this.lastFrame)); // rAF peut dater d'avant play()
    this.lastFrame = now;
    const time = this.snapshot.time + elapsed;
    if (time >= this.duration) {
      this.emit({ time: this.duration, playing: false });
      return;
    }
    this.emit({ time, playing: true });
    this.rafId = requestAnimationFrame(this.tick);
  };

  private emit(snapshot: ClockSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}
