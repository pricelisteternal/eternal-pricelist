import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let notified = false;
    const notifyUpdate = () => {
      if (notified) return;
      notified = true;
      window.dispatchEvent(new CustomEvent('eternal-app-update'));
    };

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController) {
        notifyUpdate();
      }
    });

    navigator.serviceWorker
      .register('./sw.js', { scope: './', updateViaCache: 'none' })
      .then((reg) => {
        if (hadController && reg.waiting) {
          notifyUpdate();
        }
        reg.addEventListener('updatefound', () => {
          const worker = reg.installing;
          if (!worker) return;
          worker.addEventListener('statechange', () => {
            if (worker.state === 'activated' && hadController) {
              notifyUpdate();
            }
          });
        });
      })
      .catch(() => {
        // Ignore SW registration failure on unsupported/private contexts
      });
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
