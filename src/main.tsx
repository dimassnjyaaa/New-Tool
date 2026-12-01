import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// Register PWA service worker safely without blocking app render or breaking embedded previews
try {
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }

  if (import.meta.env.DEV && inIframe) {
    // Clear any stale dev service worker cached in the AI Studio preview iframe
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker
        .getRegistrations()
        .then((regs) => Promise.all(regs.map((r) => r.unregister())))
        .catch(() => {});
    }
    if ('caches' in window) {
      caches
        .keys()
        .then((keys) =>
          Promise.all(
            keys
              .filter((k) => k.includes('workbox'))
              .map((k) => caches.delete(k))
          )
        )
        .catch(() => {});
    }
  } else {
    registerSW({
      immediate: true,
      onNeedReload() {
        // Avoid unexpected forced reload loops inside preview or standalone sessions
      },
      onRegisterError(error) {
        console.warn('Service worker registration skipped:', error);
      },
    });
  }
} catch (error) {
  console.warn('Service worker setup skipped:', error);
}
