/* Esterea admin service worker.
   Deliberately small, and safe for a till that handles money:
   - Pages (navigations) are network-first, so every deploy is picked up at
     once while online. A cached shell is only served when offline.
   - Hashed build files in /assets/ never change, so they are cache-first.
   - Nothing else is touched: Supabase, Paystack, Cloudinary, fonts and every
     non-GET request go straight to the network and are never stored, so no
     admin data, order or customer detail is ever written to the cache. */
const VERSION = 'v1'
const SHELL = `esterea-shell-${VERSION}`
const ASSETS = `esterea-assets-${VERSION}`
const MAX_ASSETS = 80

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(['/', '/admin.webmanifest', '/icons/icon-192.png'])).catch(() => {}))
  self.skipWaiting()
})

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== SHELL && k !== ASSETS) await caches.delete(k)
    await self.clients.claim()
  })())
})

async function trim(cacheName, max) {
  const c = await caches.open(cacheName)
  const keys = await c.keys()
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i])
}

self.addEventListener('fetch', e => {
  const req = e.request
  if (req.method !== 'GET') return
  const url = new URL(req.url)
  if (url.origin !== self.location.origin) return          // APIs, images, fonts: never cached

  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-store' })
        if (res.ok) (await caches.open(SHELL)).put('/', res.clone())
        return res
      } catch {
        return (await caches.match('/')) || new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } })
      }
    })())
    return
  }

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const hit = await caches.match(req)
      if (hit) return hit
      const res = await fetch(req)
      if (res.ok) { (await caches.open(ASSETS)).put(req, res.clone()); trim(ASSETS, MAX_ASSETS) }
      return res
    })())
  }
  // anything else same-origin (sw.js, manifest, icons, favicon): default network handling
})
