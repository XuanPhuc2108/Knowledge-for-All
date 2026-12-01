const CACHE_PREFIX = 'knowledge-for-all-shell-'
const CACHE_NAME = `${CACHE_PREFIX}v3`
const APP_SHELL = ['/manifest.webmanifest', '/pwa-icon.svg', '/pwa-icon-maskable.svg']

function hasExpectedContentType(request, response) {
  if (!response.ok) return false

  const pathname = new URL(request.url).pathname.toLowerCase()
  const contentType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  const expectedTypes = {
    '.css': /^text\/css$/,
    '.js': /^(?:text|application)\/javascript$/,
    '.svg': /^image\/svg\+xml$/,
    '.png': /^image\/png$/,
    '.webp': /^image\/webp$/,
    '.woff': /^(?:font\/woff|application\/font-woff)$/,
    '.woff2': /^(?:font\/woff2|application\/font-woff2)$/,
  }
  const extension = pathname.match(/\.[^.]+$/)?.[0]
  return Boolean(extension && contentType && expectedTypes[extension]?.test(contentType))
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL)),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  )
})

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') void self.skipWaiting()
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  const url = new URL(request.url)

  if (
    request.method !== 'GET' ||
    url.origin !== self.location.origin ||
    url.pathname === '/sw.js' ||
    url.pathname.startsWith('/auth/') ||
    url.pathname.startsWith('/rest/') ||
    url.pathname.startsWith('/storage/') ||
    url.pathname.startsWith('/functions/')
  ) {
    return
  }

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request))
    return
  }

  if (url.pathname.startsWith('/assets/') || /\.(?:css|js|svg|png|webp|woff2?)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached

        return fetch(request).then((response) => {
          if (hasExpectedContentType(request, response)) {
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(request, response.clone())),
            )
          }
          return response
        })
      }),
    )
  }
})
