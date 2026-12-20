import { createRoot } from 'react-dom/client';
import './i18n/index.ts';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {});
    });
  } else {
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => {
        for (const r of regs) void r.unregister();
      })
      .catch(() => {});
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) => {
          for (const k of keys) void caches.delete(k);
        })
        .catch(() => {});
    }
  }
}

createRoot(document.getElementById('root')!).render(<App />);
