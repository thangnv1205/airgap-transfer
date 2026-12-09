import { start } from './ui/app.js';

const isSingle = import.meta.env.MODE === 'single';

if (!isSingle && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => undefined);
}

if (!isSingle) {
  const manifestLink = document.createElement('link');
  manifestLink.rel = 'manifest';
  manifestLink.href = './manifest.webmanifest';
  document.head.appendChild(manifestLink);
}

start();
