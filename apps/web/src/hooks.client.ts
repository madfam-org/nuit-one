import type { ClientInit } from '@sveltejs/kit';
import { dev, version } from '$app/environment';
import { base } from '$app/paths';

// The edge can keep /service-worker.js for hours. Associate the installer
// with this shell, preserving the default scope and waiting lifecycle.
export const init: ClientInit = () => {
  if (!('serviceWorker' in navigator)) return;

  const register = async () => {
    try {
      await navigator.serviceWorker.register(`${base}/service-worker.js?build=${encodeURIComponent(version)}`, {
        type: dev ? 'module' : 'classic',
        updateViaCache: 'none',
      });
    } catch {
      // A browser that disallows offline storage can still play online.
    }
  };

  if (document.readyState === 'complete') void register();
  else window.addEventListener('load', register, { once: true });
};
