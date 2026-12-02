const { randomBytes } = require('node:crypto')
const { isLocalAppURL } = require('../origin.cjs')
const { allowedTypes, mediaResponse } = require('./media-response.cjs')

const openChannel = 'xim:e2ee:media-open'
const readChannel = 'xim:e2ee:media-read'
const cancelChannel = 'xim:e2ee:media-cancel'
const revokedChannel = 'xim:e2ee:media-revoked'
const replyChannel = 'xim:e2ee:media-reply'
const releaseChannel = 'xim:e2ee:media-release'
const prefix = '/__xim_e2ee_media/'

/** Short-lived bearer URLs exist only in memory and are revoked with the owning
 * document. This router cannot read files, fetch remote URLs or obtain keys.
 */
function installEncryptedMedia ({ ipcMain, isTrustedWebContents }) {
  let active = true
  let sequence = 0
  const leases = new Map()
  const pending = new Map()
  const authorized = (sender, frame) => active && !!sender && !sender.isDestroyed() && isTrustedWebContents(sender)
    && !!frame && frame === sender.mainFrame && isLocalAppURL(frame.url)
  const validToken = token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token)
  const revoke = token => {
    const lease = leases.get(token)
    if (!lease) return
    leases.delete(token)
    if (!lease.sender.isDestroyed())
      try { lease.sender.send(revokedChannel, { token }) } catch {}
    clearTimeout(lease.expiry)
    lease.sender.removeListener('destroyed', lease.revoke)
    lease.sender.removeListener('did-start-navigation', lease.navigate)
    for (const [id, item] of pending) if (item.token === token) { pending.delete(id); item.cleanup(); item.reject(new Error('Media unavailable')) }
  }
  const current = lease => leases.get(lease.token) === lease && authorized(lease.sender, lease.frame)
  const touch = lease => {
    clearTimeout(lease.expiry)
    lease.expiry = setTimeout(lease.revoke, 5 * 60 * 1000)
    lease.expiry.unref?.()
  }
  const read = (lease, start, length, signal) => new Promise((resolve, reject) => {
    if (!current(lease) || signal.aborted || lease.inFlight >= 2) { reject(new Error('Media unavailable')); return }
    touch(lease)
    const id = ++sequence
    const abort = () => {
      const item = pending.get(id)
      if (!item) return
      pending.delete(id)
      item.cleanup()
      if (!lease.sender.isDestroyed())
        try { lease.sender.send(cancelChannel, { token: lease.token, id }) } catch {}
      reject(new Error('Media unavailable'))
    }
    const timer = setTimeout(abort, 35000)
    lease.inFlight++
    const cleanup = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); lease.inFlight-- }
    pending.set(id, { token: lease.token, length, resolve, reject, cleanup })
    signal.addEventListener('abort', abort, { once: true })
    try { lease.sender.send(readChannel, { token: lease.token, id, start, length }) } catch { abort() }
  })
  ipcMain.handle(openChannel, async (event, metadata) => {
    if (!authorized(event.sender, event.senderFrame) || !metadata || Object.keys(metadata).sort().join(',') !== 'mime,size'
      || !Number.isSafeInteger(metadata.size) || metadata.size < 1 || !allowedTypes.has(metadata.mime)
      || leases.size >= 64 || [...leases.values()].filter(value => value.sender === event.sender).length >= 16)
      throw new Error('Desktop media is unavailable')
    const token = randomBytes(32).toString('hex')
    const lease = { token, sender: event.sender, frame: event.senderFrame, mime: metadata.mime, size: metadata.size, inFlight: 0,
      revoke: () => revoke(token), navigate: (_event, _url, inPlace, mainFrame) => { if (mainFrame && !inPlace) revoke(token) },
    }
    leases.set(token, lease)
    lease.sender.once('destroyed', lease.revoke)
    lease.sender.on('did-start-navigation', lease.navigate)
    touch(lease)
    return { token, uri: 'app://xim' + prefix + token }
  })
  const reply = (event, data) => {
    const bytes = data?.bytes instanceof Uint8Array ? data.bytes : undefined
    try {
      if (!data || !Number.isSafeInteger(data.id) || !validToken(data.token)) return
      const lease = leases.get(data.token)
      const item = pending.get(data.id)
      if (!lease || !item || item.token !== data.token || !current(lease) || event.sender !== lease.sender || event.senderFrame !== lease.frame) return
      pending.delete(data.id)
      item.cleanup()
      if (data.failed || bytes?.byteLength !== item.length) { item.reject(new Error('Media unavailable')); return }
      item.resolve(Uint8Array.from(bytes))
    } finally {
      if (bytes?.byteLength) bytes.fill(0)
    }
  }
  const release = (event, token) => {
    const lease = validToken(token) && leases.get(token)
    if (lease && event.sender === lease.sender && event.senderFrame === lease.frame) revoke(token)
  }
  ipcMain.on(replyChannel, reply)
  ipcMain.on(releaseChannel, release)
  return {
    handle (request) {
      const url = new URL(request.url)
      if (!url.pathname.startsWith(prefix)) return
      const token = url.pathname.slice(prefix.length)
      const lease = validToken(token) && leases.get(token)
      if (!isLocalAppURL(request.url) || url.search || url.hash || !lease || !current(lease))
        return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
      touch(lease)
      return mediaResponse({ size: lease.size, mime: lease.mime, current: () => current(lease), read: (start, length, signal) => read(lease, start, length, signal) }, request)
    },
    dispose () {
      active = false
      for (const token of [...leases.keys()]) revoke(token)
      ipcMain.removeHandler(openChannel)
      ipcMain.removeListener(replyChannel, reply)
      ipcMain.removeListener(releaseChannel, release)
    },
  }
}
module.exports = { installEncryptedMedia }
