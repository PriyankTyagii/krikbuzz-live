import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { watchForInstall } from './install.ts';
import './tokens.css';

const host = document.getElementById('root');
if (!host) throw new Error('No #root in index.html');

// The app opens offline, wicket alerts or not. The dev server has no worker to offer.
if ('serviceWorker' in navigator && window.location.port !== '5173') {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => {}));
}

watchForInstall();

createRoot(host).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
