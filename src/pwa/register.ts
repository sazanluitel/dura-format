import { isTauri } from '@tauri-apps/api/core';
import { byId } from '../ui/dom';
import { confirmDialog } from '../ui/confirm';
import { hasUnsavedChanges } from '../document/unsaved';

/** Service workers only run on HTTPS, or on this computer for testing. */
function secureEnough(): boolean {
  return window.isSecureContext && location.protocol !== 'file:';
}

/**
 * Registers the offline service worker (production builds only; the dev server must always serve fresh
 * files). A new version waits until the user restarts, because swapping files under a running page
 * could break code it loads later, such as the Word converter.
 */
export function registerServiceWorker(): void {
  // The desktop app has its files on disk already and updates through its installer.
  if (!import.meta.env.PROD || isTauri() || !('serviceWorker' in navigator) || !secureEnough()) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).then(watchForUpdates, (err: unknown) => {
      // The app still works online without it; only offline use is lost.
      console.warn('Could not register the offline service worker', err);
    });
  });
}

function watchForUpdates(reg: ServiceWorkerRegistration): void {
  if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const next = reg.installing;
    next?.addEventListener('statechange', () => {
      // With no controller this is the first install, not an update.
      if (next.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(next);
    });
  });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!restartRequested || reloading) return;
    reloading = true;
    location.reload();
  });
  // Long-running windows (an installed app left open) check for a new version every few hours.
  setInterval(
    () => void reg.update().catch((err: unknown) => console.warn('Update check failed', err)),
    4 * 60 * 60 * 1000,
  );
}

let restartRequested = false;

function offerUpdate(worker: ServiceWorker): void {
  const bar = byId('update');
  bar.hidden = false;
  byId('updateLater').onclick = () => (bar.hidden = true);
  byId('updateGo').onclick = async () => {
    if (
      hasUnsavedChanges() &&
      !(await confirmDialog({
        title: 'Restart Dura Format?',
        text: 'The open PDF has changes that are not saved. Restarting closes it and the changes are lost.',
        ok: 'Restart',
      }))
    )
      return;
    bar.hidden = true;
    restartRequested = true;
    worker.postMessage('skip-waiting');
  };
}
