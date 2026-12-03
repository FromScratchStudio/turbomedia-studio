type Listener = () => void;

/**
 * Petit magasin d'état d'interface d'un outil de la scène (mode, sélection…), à brancher sur
 * `useSyncExternalStore`. Volontairement hors du magasin du projet (comme `PlaybackClock`) : une
 * sélection n'est pas une modification du projet et n'a rien à faire dans l'historique annuler/rétablir.
 */
export class ToolStore<S extends object> {
  private readonly listeners = new Set<Listener>();

  constructor(private state: S) {}

  readonly getSnapshot = (): S => this.state;

  readonly subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set(patch: Partial<S>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }
}
