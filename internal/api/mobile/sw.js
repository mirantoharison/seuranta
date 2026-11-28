// Service worker minimal : rend la page installable. Aucune donnée n'est mise en cache (l'API reste toujours en direct).
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('fetch', () => {})
