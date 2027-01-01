/// <reference lib="webworker" />
declare const self: ServiceWorkerGlobalScope;

export async function activateShell(current: string, version: string) {
  const stale = (await caches.keys()).filter((key) => key.startsWith('nuit-app-') && key !== current);
  await Promise.all(stale.map((key) => caches.delete(key)));

  // A new synthesis worker imports the player again when the instrument changes.
  // Let a first visit use the installed shell without reloading mid-performance.
  // claim() targets the entire scope, so leave updates and other tabs alone.
  if (stale.length || new URL(self.location.href).searchParams.get('build') !== version) return;
  try {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.length !== 1) return;
    const practice = new URL('practice/synesthesia', self.registration.scope);
    const page = new URL(windows[0].url);
    if (page.origin === practice.origin && page.pathname.replace(/\/$/, '') === practice.pathname) {
      await self.clients.claim();
    }
  } catch {
    // The current page can still play online and reload into the installed shell.
  }
}
