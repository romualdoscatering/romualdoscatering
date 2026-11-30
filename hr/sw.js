/* The old /hr time clock is retired. This replaces its offline copy: it deletes the saved files and removes itself,
   so devices that used the old clock load the "moved" page and go to /app/clock. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) await caches.delete(k);
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate('/app/clock/');
})()));
