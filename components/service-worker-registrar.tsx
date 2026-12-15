'use client';

import { useEffect } from 'react';

/** Registers the service worker for "Add to Home Screen" support. */
export function ServiceWorkerRegistrar() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    }
  }, []);
  return null;
}
