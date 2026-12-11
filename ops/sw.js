/* /ops is closed. This removes the old home-screen helper and reloads open /ops pages into the staff app. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil((async () => {
  await self.registration.unregister();
  for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate('/app/#/r/kitchen');
})()));
