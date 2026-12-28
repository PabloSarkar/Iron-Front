import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './ui/App';
import './ui/styles/global.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Dev-only debug handle for automated playtests (stripped from production builds).
if (import.meta.env.DEV) {
  void Promise.all([import('./state/GameController'), import('./state/store')]).then(([c, s]) => {
    (window as unknown as Record<string, unknown>).__IF = { controller: c.controller, store: s.useStore };
  });
}
