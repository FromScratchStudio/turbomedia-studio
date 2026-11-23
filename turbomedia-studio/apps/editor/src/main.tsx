import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { injectPlayerStyles } from '@turbomedia/player';
import { App } from './App';
import './styles.css';

injectPlayerStyles();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
