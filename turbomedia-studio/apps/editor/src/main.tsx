import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { injectPlayerStyles } from '@turbomedia/player';
import { App } from './App';
import { applyTheme, hasStoredTheme, initialTheme } from './components/theme';
import './styles.css';

injectPlayerStyles();

applyTheme(initialTheme());
// Sans choix mémorisé, l'éditeur suit le thème du système en direct.
matchMedia('(prefers-color-scheme: light)').addEventListener('change', (e) => {
  if (!hasStoredTheme()) applyTheme(e.matches ? 'light' : 'dark');
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
