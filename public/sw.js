self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim())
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
