/** Phrase affichée sous la barre de progression de l'écran de chargement. */
export const SPLASH_MESSAGE = 'Le temps est précieux. Si tu as quelque chose d’important ou de mieux à faire, fais-le maintenant.';

/**
 * Écran de chargement du player : logo HINOIA centré (qui « respire » doucement), fine barre de
 * progression et phrase en dessous (`SPLASH_MESSAGE`). Le fond est opaque d'emblée (couleur des bandes
 * du player : aucune rupture visuelle), mais le contenu n'apparaît qu'après un court délai (CSS) — un
 * chargement quasi instantané (ressources en cache) ne produit donc pas de flash. Disparition en fondu
 * (CSS, sans minuterie JS).
 */
export class Splash {
  readonly el: HTMLDivElement;
  private readonly bar: HTMLDivElement;

  constructor(doc: Document) {
    this.el = doc.createElement('div');
    this.el.className = 'tm-splash tm-splash--done';
    this.el.setAttribute('role', 'progressbar');
    this.el.setAttribute('aria-label', 'Chargement de la séquence');
    this.el.setAttribute('aria-valuemin', '0');
    this.el.setAttribute('aria-valuemax', '100');

    const content = doc.createElement('div');
    content.className = 'tm-splash__content';
    const logo = doc.createElement('span');
    logo.className = 'tm-splash__logo';
    const track = doc.createElement('div');
    track.className = 'tm-splash__track';
    this.bar = doc.createElement('div');
    this.bar.className = 'tm-splash__bar';
    track.appendChild(this.bar);
    const message = doc.createElement('p');
    message.className = 'tm-splash__message';
    message.textContent = SPLASH_MESSAGE;
    content.append(logo, track, message);
    this.el.appendChild(content);
  }

  get visible(): boolean {
    return !this.el.classList.contains('tm-splash--done');
  }

  /** Affiche l'écran, progression à zéro ; `indeterminate` : quantité à charger encore inconnue (JSON du projet). */
  show(indeterminate = false): void {
    this.el.classList.toggle('tm-splash--indeterminate', indeterminate);
    this.el.classList.remove('tm-splash--done');
    this.el.setAttribute('aria-busy', 'true');
    this.setProgress(0);
  }

  /** Progression 0–1. Un minimum visible dès le départ : la barre signale tout de suite que ça avance. */
  setProgress(ratio: number): void {
    const clamped = Math.min(1, Math.max(0, ratio));
    this.bar.style.transform = `scaleX(${Math.max(0.04, clamped)})`;
    this.el.setAttribute('aria-valuenow', String(Math.round(clamped * 100)));
  }

  /** Barre pleine puis fondu de sortie. */
  hide(): void {
    if (!this.visible) return;
    this.setProgress(1);
    this.el.classList.add('tm-splash--done');
    this.el.removeAttribute('aria-busy');
  }
}
