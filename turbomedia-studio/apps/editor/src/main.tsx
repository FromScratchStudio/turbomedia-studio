import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { injectPlayerStyles } from '@turbomedia/player';
import { App } from './App';
import { loadComicFonts } from './components/comicFonts';
import { applyTheme, initialTheme } from './components/theme';
import './styles.css';

injectPlayerStyles();
// Polices BD : hors du bundle principal, déclarées dès qu'elles arrivent (voir components/comicFonts.ts).
void loadComicFonts().then(({ injectComicFonts }) => injectComicFonts());

applyTheme(initialTheme());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
