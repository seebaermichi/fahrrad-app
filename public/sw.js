// Service Worker: hält die App-Shell offline verfügbar, damit die App vom Homescreen auch
// ohne Netz startet. Kartenkacheln gehen bewusst am Service Worker vorbei.
//
// Bei jedem Release VERSION hochzählen (gleiche Nummer wie APP_VERSION in app.js). Dadurch
// ändert sich diese Datei, der Browser installiert den neuen Service Worker und räumt den
// alten Cache ab. Anders als beim Wäsche-Tool wird die offene App dabei NICHT neu geladen –
// das würde eine laufende Fahrt unterbrechen. Die neue Version kommt beim nächsten Öffnen.
const VERSION = '0.3.0'
const CACHE = `fahrrad-${VERSION}`

const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest', 'icon-192.png']
const CDN = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
]

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE)
      await cache.addAll(SHELL)
      await Promise.all(
        CDN.map((url) =>
          fetch(url, { mode: 'cors', credentials: 'omit' })
            .then((res) => res.ok && cache.put(url, res))
            .catch(() => {}),
        ),
      )
      await self.skipWaiting()
    })().catch(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  // Leaflet vom CDN: versioniert und unveränderlich → Cache zuerst.
  if (CDN.includes(url.href)) {
    event.respondWith(
      caches.match(url.href).then(
        (hit) =>
          hit ??
          fetch(request).then((res) => {
            if (res.ok) {
              const copy = res.clone()
              caches.open(CACHE).then((cache) => cache.put(url.href, copy))
            }
            return res
          }),
      ),
    )
    return
  }

  // Alles andere Fremde (v. a. Kartenkacheln) nicht anfassen.
  if (url.origin !== self.location.origin) return

  // Eigene Dateien: Netz zuerst, damit Updates sofort ankommen; Cache nur als Offline-Fallback.
  // `cache: 'no-cache'` zwingt Safari, beim Server nachzufragen (siehe Wäsche-Tool).
  event.respondWith(
    fetch(request, { cache: 'no-cache' })
      .then((response) => {
        if (response.ok) {
          const copy = response.clone()
          caches.open(CACHE).then((cache) => cache.put(request, copy))
        }
        return response
      })
      .catch(() =>
        caches
          .match(request, { ignoreSearch: true })
          .then((hit) => hit ?? caches.match('index.html')),
      ),
  )
})
