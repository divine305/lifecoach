self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('lifeos-') && !['lifeos-shell-v1', 'lifeos-assets-v1'].includes(key))
          .map((key) => caches.delete(key)),
      )),
      self.clients.claim(),
    ]),
  )
})

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return
  const requestUrl = new URL(event.request.url)
  if (requestUrl.origin !== self.location.origin) return

  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone()
            caches.open('lifeos-shell-v1').then((cache) => cache.put('/index.html', copy))
          }
          return response
        })
        .catch(async () => {
          const cached = await caches.match('/index.html')
          return cached || Response.error()
        }),
    )
    return
  }

  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request).then((response) => {
      if (response.ok) {
        const copy = response.clone()
        caches.open('lifeos-assets-v1').then((cache) => cache.put(event.request, copy))
      }
      return response
    })),
  )
})

self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch (error) {
    console.error('LifeOS received an invalid push notification payload.', error)
  }

  const title = typeof payload.title === 'string' && payload.title ? payload.title : 'LifeOS reminder'
  const options = {
    body: typeof payload.body === 'string' ? payload.body : '',
    icon: '/pwa-icon-192.png',
    badge: '/pwa-icon-192.png',
    tag: typeof payload.tag === 'string' ? payload.tag : undefined,
    data: { actionUrl: typeof payload.actionUrl === 'string' ? payload.actionUrl : '/notifications' },
  }

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const actionUrl = event.notification.data?.actionUrl
  let targetUrl = new URL('/notifications', self.location.origin)
  if (typeof actionUrl === 'string') {
    try {
      const candidate = new URL(actionUrl, self.location.origin)
      if (candidate.origin === self.location.origin) targetUrl = candidate
    } catch (error) {
      console.error('LifeOS received an invalid notification destination.', error)
    }
  }

  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
    const appClient = clients.find((client) => new URL(client.url).origin === self.location.origin)
    if (appClient) {
      return appClient.navigate(targetUrl.href).then((client) => client?.focus())
    }
    return self.clients.openWindow(targetUrl.href)
  }))
})
