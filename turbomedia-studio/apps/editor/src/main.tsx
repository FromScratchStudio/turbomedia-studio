import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { injectPlayerStyles } from '@turbomedia/player';
import { App } from './App';
import { loadComicFonts } from './components/comicFonts';
import { displayState } from './components/display';
import { applyTheme, initialTheme } from './components/theme';
import './styles.css';

injectPlayerStyles();
// Polices BD : hors du bundle principal, déclarées dès qu'elles arrivent (voir components/comicFonts.ts).
void loadComicFonts().then(({ injectComicFonts }) => injectComicFonts());

applyTheme(initialTheme());
displayState(); // pose `data-density` (taille des commandes) avant le premier rendu

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
