/** Phrase affichée par défaut sous la barre de progression de l'écran de chargement. */
export const SPLASH_MESSAGE = 'Le temps est précieux. Si tu as quelque chose d’important ou de mieux à faire, fais-le maintenant.';

/** Contenu de l'écran de chargement ; tout champ absent garde sa valeur par défaut. */
export interface SplashContent {
  /** Phrase sous la barre. Absente : `SPLASH_MESSAGE` ; vide (ou blanche) : aucune phrase. */
  message?: string;
  /** URL d'un logo remplaçant celui de HINOIA. */
  logoUrl?: string;
  /** Logo personnalisé teinté aux couleurs du thème (silhouette) plutôt qu'affiché tel quel. */
  logoTint?: boolean;
  /** Ni logo ni phrase : seulement la barre (écran provisoire avant de connaître le projet, pour ne pas montrer un logo qui changerait). */
  bare?: boolean;
}

/** Message effectivement affiché pour `message` (`undefined` : rien à afficher). */
export function splashMessage(message: string | undefined): string | undefined {
  if (message === undefined) return SPLASH_MESSAGE;
  return message.trim() === '' ? undefined : message.trim();
}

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

  constructor(doc: Document, content: SplashContent = {}) {
    this.el = doc.createElement('div');
    this.el.className = 'tm-splash tm-splash--done';
    this.el.setAttribute('role', 'progressbar');
    this.el.setAttribute('aria-label', 'Chargement de la séquence');
    this.el.setAttribute('aria-valuemin', '0');
    this.el.setAttribute('aria-valuemax', '100');

    const body = doc.createElement('div');
    body.className = 'tm-splash__content';
    const track = doc.createElement('div');
    track.className = 'tm-splash__track';
    this.bar = doc.createElement('div');
    this.bar.className = 'tm-splash__bar';
    track.appendChild(this.bar);
    const text = content.bare ? undefined : splashMessage(content.message);
    const logo = content.bare ? null : this.buildLogo(doc, content);
    const message = text === undefined ? null : doc.createElement('p');
    if (message) {
      message.className = 'tm-splash__message';
      message.textContent = text ?? '';
    }
    body.append(...[logo, track, message].filter((n): n is HTMLElement => n !== null));
    this.el.appendChild(body);
  }

  /**
   * Logo par défaut (HINOIA, masque CSS teinté par la couleur du texte) ; ou logo du projet : en
   * silhouette teintée (`logoTint`, même masque), ou image affichée telle quelle.
   */
  private buildLogo(doc: Document, content: SplashContent): HTMLElement {
    const url = content.logoUrl;
    if (url && !content.logoTint) {
      const img = doc.createElement('img');
      img.className = 'tm-splash__logo tm-splash__logo--image';
      img.alt = '';
      img.decoding = 'async';
      img.src = url;
      return img;
    }
    const logo = doc.createElement('span');
    logo.className = 'tm-splash__logo';
    if (url) {
      const mask = `url("${url.replace(/["\\]/g, (c) => `\\${c}`)}")`;
      logo.style.setProperty('-webkit-mask-image', mask);
      logo.style.setProperty('mask-image', mask);
    }
    return logo;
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
