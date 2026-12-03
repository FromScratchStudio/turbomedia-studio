import { toggleTheme, useTheme } from './theme';

/**
 * Logo HINOIA : image allégée (256 px, palette 4 bits, ~9 Ko) utilisée comme MASQUE CSS teinté par
 * `currentColor` (voir `.hinoia-logo` dans `styles.css`) — il s'inverse donc tout seul avec le thème.
 */
export function HinoiaLogo({ className = '' }: { className?: string }) {
  return <span className={`hinoia-logo ${className}`.trim()} role="img" aria-label="HINOIA" title="HINOIA" />;
}

/** Bascule clair/sombre (mémorisée dans le navigateur). */
export function ThemeToggle() {
  const theme = useTheme();
  const label = theme === 'light' ? 'Passer en thème sombre' : 'Passer en thème clair';
  return (
    <button type="button" className="icon-button theme-toggle" onClick={toggleTheme} title={label} aria-label={label}>
      {theme === 'light' ? '☾' : '☀'}
    </button>
  );
}
