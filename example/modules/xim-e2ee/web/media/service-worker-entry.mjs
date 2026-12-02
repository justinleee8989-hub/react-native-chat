import { attachMediaReadPort } from '../../../../features/im/infrastructure/e2ee/web/media-read-port.ts'
import { authenticatedMediaResponse } from '../../../../features/im/infrastructure/e2ee/web/media-stream.ts'

const leases = new Map()
const base = new URL(self.registration.scope)
const player = new URL('./player.html', base).href
const allowed = new Set(['audio/aac','audio/flac','audio/mp4','audio/mpeg','audio/ogg','audio/wav','audio/webm','video/mp4','video/ogg','video/quicktime','video/webm','image/jpeg','image/png','image/webp','image/gif','image/avif'])
const release = id => { const lease = leases.get(id); leases.delete(id); lease?.reader.close() }
const validClient = (client, token) => client?.type === 'window' && client.url === player + '#' + token
const prune = () => { for (const [id, lease] of leases) if (lease.expires < Date.now()) release(id) }
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()))
self.addEventListener('message', event => {
  const data = event.data
  if (!data || !/^[a-f0-9]{32}$/.test(data.token) || !validClient(event.source, data.token)) {
    event.ports.forEach(port => port.close())
    return
  }
  prune()
  const id = event.source.id
  if (data.type === 'xim:media:release') { release(id); return }
  if (data.type === 'xim:media:retain') {
    const lease = leases.get(id)
    if (lease?.token === data.token) lease.expires = Date.now() + 90000
    return
  }
  if (data.type !== 'xim:media:register' || event.ports.length !== 2 || leases.size >= 32
    || !Number.isSafeInteger(data.size) || data.size < 1 || !allowed.has(data.mime)) {
    event.ports.forEach(port => port.close())
    return
  }
  release(id)
  const reader = attachMediaReadPort(event.ports[0], () => leases.delete(id))
  leases.set(id, { token: data.token, reader, size: data.size, mime: data.mime, expires: Date.now() + 90000 })
  event.ports[1].postMessage({ type: 'xim:media:registered', token: data.token })
  event.ports[1].close()
})
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url)
  if (url.origin !== base.origin || !url.pathname.startsWith(base.pathname + 'bytes/')) return
  event.respondWith((async () => {
    prune()
    const lease = leases.get(event.clientId)
    const client = await self.clients.get(event.clientId)
    if (!lease || !validClient(client, lease.token) || url.href !== new URL('./bytes/' + lease.token, base).href)
      return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    return authenticatedMediaResponse({ size: lease.size, mime: lease.mime,
      current: () => leases.get(event.clientId) === lease && lease.reader.current() && lease.expires >= Date.now(),
      read: lease.reader.read,
    }, event.request)
  })().catch(() => new Response(null, { status: 503, headers: { 'Cache-Control': 'no-store' } })))
})
