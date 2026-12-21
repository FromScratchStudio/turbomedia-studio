import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DENSITY_LABELS, LAYOUT_LABELS, setDisplaySettings, useDisplay, type DensityPreference, type LayoutPreference } from '../components/display';

const LAYOUT_CHOICES: LayoutPreference[] = ['auto', 'desktop', 'tablet'];
const DENSITY_CHOICES: DensityPreference[] = ['auto', 'compact', 'comfortable'];

/** Réglages d'affichage (disposition, taille des commandes), mémorisés sur cet appareil. */
export function DisplaySettingsFields() {
  const { settings, layout, density } = useDisplay();
  return (
    <div className="display-settings">
      <div className="display-settings__group" role="radiogroup" aria-label="Disposition">
        <span className="display-settings__label">Disposition</span>
        <div className="segmented">
          {LAYOUT_CHOICES.map((choice) => (
            <button key={choice} type="button" role="radio" aria-checked={settings.layout === choice} className={settings.layout === choice ? 'active' : ''} onClick={() => setDisplaySettings({ layout: choice })}>
              {LAYOUT_LABELS[choice]}
            </button>
          ))}
        </div>
        <span className="hint">
          {settings.layout === 'auto' ? `Actuellement : ${LAYOUT_LABELS[layout].toLowerCase()} (selon la taille de l’écran). ` : ''}
          Tablette : scène pleine largeur, panneaux Ressources et Propriétés ouverts à la demande.
        </span>
      </div>
      <div className="display-settings__group" role="radiogroup" aria-label="Taille des commandes">
        <span className="display-settings__label">Taille des commandes</span>
        <div className="segmented">
          {DENSITY_CHOICES.map((choice) => (
            <button key={choice} type="button" role="radio" aria-checked={settings.density === choice} className={settings.density === choice ? 'active' : ''} onClick={() => setDisplaySettings({ density: choice })}>
              {DENSITY_LABELS[choice]}
            </button>
          ))}
        </div>
        {settings.density === 'auto' && <span className="hint">Actuellement : {DENSITY_LABELS[density].toLowerCase()}.</span>}
      </div>
    </div>
  );
}

/**
 * Bouton qui ouvre un panneau flottant sous lui. Se ferme en touchant/cliquant ailleurs ou avec Échap
 * (pas au survol : inutilisable au doigt).
 */
export function PopoverButton({ label, title, className, children }: { label: ReactNode; title: string; className?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className="topbar__popover" ref={root}>
      <button type="button" className={`${className ?? ''}${open ? ' active' : ''}`} onClick={() => setOpen((o) => !o)} title={title} aria-label={title} aria-expanded={open}>
        {label}
      </button>
      {open && <div className="popover popover--menu">{children(() => setOpen(false))}</div>}
    </div>
  );
}
