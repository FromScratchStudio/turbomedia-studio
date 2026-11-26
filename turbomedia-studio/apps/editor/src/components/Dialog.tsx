import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { startDrag } from './drag';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  wide?: boolean;
  className?: string;
  /** Fenêtre flottante : centrée par défaut au premier affichage, mais déplaçable (en-tête) et redimensionnable (coin). */
  floating?: boolean;
}

interface FloatBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_FLOAT_WIDTH = 360;
const MIN_FLOAT_HEIGHT = 240;

export function Dialog({ title, onClose, children, footer, wide, className, floating }: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [floatBox, setFloatBox] = useState<FloatBox | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);

  // Fenêtre flottante : mesure la taille naturelle (celle que donnerait le CSS centré) puis la fige, centrée, au premier affichage.
  useEffect(() => {
    if (!floating || floatBox) return;
    const rect = panelRef.current?.getBoundingClientRect();
    if (!rect) return;
    setFloatBox({
      x: Math.round((window.innerWidth - rect.width) / 2),
      y: Math.round((window.innerHeight - rect.height) / 2),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }, [floating, floatBox]);

  const startMove = (e: ReactPointerEvent) => {
    if (!floatBox || e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const origin = floatBox;
    startDrag(e, (dx, dy) =>
      setFloatBox({
        ...origin,
        x: Math.min(Math.max(0, origin.x + dx), window.innerWidth - origin.width),
        y: Math.min(Math.max(0, origin.y + dy), window.innerHeight - origin.height),
      }),
    );
  };

  const startResize = (e: ReactPointerEvent) => {
    if (!floatBox || e.button !== 0) return;
    const origin = floatBox;
    startDrag(e, (dx, dy) =>
      setFloatBox({
        ...origin,
        width: Math.min(Math.max(MIN_FLOAT_WIDTH, origin.width + dx), window.innerWidth - origin.x),
        height: Math.min(Math.max(MIN_FLOAT_HEIGHT, origin.height + dy), window.innerHeight - origin.y),
      }),
    );
  };

  const floatStyle: CSSProperties | undefined = !floating
    ? undefined
    : floatBox
      ? { position: 'fixed', left: floatBox.x, top: floatBox.y, width: floatBox.width, height: floatBox.height, margin: 0 }
      : { visibility: 'hidden' }; // premier rendu : mesure la taille naturelle avant d'afficher, centré

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panelRef}
        className={['dialog', wide && 'dialog--wide', floating && 'dialog--floating', className].filter(Boolean).join(' ')}
        style={floatStyle}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="dialog__header" onPointerDown={floating ? startMove : undefined}>
          <h2>{title}</h2>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Fermer">
            ✕
          </button>
        </header>
        <div className="dialog__body">{children}</div>
        {footer && <footer className="dialog__footer">{footer}</footer>}
        {floating && <span className="dialog__resize-handle" onPointerDown={startResize} title="Redimensionner" />}
      </div>
    </div>
  );
}
