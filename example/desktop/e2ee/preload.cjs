const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ximEncryptionKeyring', {
  version: 1,
  removeDeviceKey: async request => {
    if (!request || typeof request.scope !== 'string' || !/^[a-f0-9]{64}$/.test(request.scope) || Object.keys(request).length !== 1)
      throw new Error('Invalid desktop encryption request')
    await ipcRenderer.invoke('xim:e2ee:remove-device-key', { scope: request.scope })
  },
  readDeviceKey: async request => {
    if (!request || typeof request.scope !== 'string' || !/^[a-f0-9]{64}$/.test(request.scope) || typeof request.existingState !== 'boolean')
      throw new Error('Invalid desktop encryption request')
    const key = await ipcRenderer.invoke('xim:e2ee:device-key', { scope: request.scope, existingState: request.existingState })
    if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
      if (key instanceof Uint8Array)
        key.fill(0)
      throw new Error('Invalid desktop encryption key')
    }
    // The worker transport must transfer this buffer and clear its receiving copy.
    return key
  },
})


// Context isolation remains on. Only metadata and bounded authenticated ranges
// cross this bridge; no filesystem paths, object URLs, keys or generic IPC API.
const mediaReaders = new Map()
let mediaGeneration = 0
ipcRenderer.on('xim:e2ee:media-read', (_event, request) => {
  const entry = mediaReaders.get(request?.token)
  if (!entry || !Number.isSafeInteger(request.id) || request.id <= entry.last || !Number.isSafeInteger(request.start) || request.start < 0
    || !Number.isSafeInteger(request.length) || request.length < 1 || request.length > 65536)
    return
  entry.last = request.id
  if (entry.pending.size >= 2 || entry.jobs >= 8) {
    ipcRenderer.send('xim:e2ee:media-reply', { token: request.token, id: request.id, failed: true })
    return
  }
  entry.pending.add(request.id)
  entry.jobs++
  void Promise.resolve().then(() => {
    if (mediaReaders.get(request.token) !== entry || !entry.pending.has(request.id))
      throw new Error('Media read was cancelled')
    return entry.read(request.id, request.start, request.length)
  }).then(bytes => {
    try {
      if (mediaReaders.get(request.token) !== entry || !entry.pending.has(request.id)) return
      if (!(bytes instanceof Uint8Array) || bytes.byteLength !== request.length) throw new Error('Invalid media response')
      ipcRenderer.send('xim:e2ee:media-reply', { token: request.token, id: request.id, bytes })
    } finally {
      if (bytes instanceof Uint8Array && bytes.byteLength) bytes.fill(0)
    }
  }).catch(() => {
    if (mediaReaders.get(request.token) === entry && entry.pending.has(request.id))
      ipcRenderer.send('xim:e2ee:media-reply', { token: request.token, id: request.id, failed: true })
  }).finally(() => { entry.pending.delete(request.id); entry.jobs-- })
})
const cancelMediaRead = (entry, id) => {
  if (!entry.pending.delete(id)) return
  try { entry.cancel(id) } catch {}
}
ipcRenderer.on('xim:e2ee:media-cancel', (_event, request) => {
  const entry = mediaReaders.get(request?.token)
  if (entry && Number.isSafeInteger(request.id)) cancelMediaRead(entry, request.id)
})
const releaseMedia = (token, notify = true) => {
  const entry = mediaReaders.get(token)
  if (!entry) return
  mediaReaders.delete(token)
  for (const id of entry.pending) cancelMediaRead(entry, id)
  if (notify) ipcRenderer.send('xim:e2ee:media-release', token)
}
ipcRenderer.on('xim:e2ee:media-revoked', (_event, request) => releaseMedia(request?.token, false))
window.addEventListener('pagehide', () => { mediaGeneration++; for (const token of [...mediaReaders.keys()]) releaseMedia(token) })
contextBridge.exposeInMainWorld('ximEncryptedMedia', {
  version: 2,
  async open (metadata, read, cancel) {
    if (!metadata || !Number.isSafeInteger(metadata.size) || metadata.size < 1 || typeof metadata.mime !== 'string' || typeof read !== 'function' || typeof cancel !== 'function' || mediaReaders.size >= 16)
      throw new Error('Invalid desktop media request')
    const generation = mediaGeneration
    const result = await ipcRenderer.invoke('xim:e2ee:media-open', { size: metadata.size, mime: metadata.mime })
    if (!result || typeof result.token !== 'string' || !/^[a-f0-9]{64}$/.test(result.token) || result.uri !== 'app://xim/__xim_e2ee_media/' + result.token)
      throw new Error('Invalid desktop media response')
    if (generation !== mediaGeneration) {
      ipcRenderer.send('xim:e2ee:media-release', result.token)
      throw new Error('Desktop document changed')
    }
    mediaReaders.set(result.token, { read, cancel, pending: new Set(), jobs: 0, last: 0 })
    return result
  },
  release: releaseMedia,
})

// 打开 a received file in its default app: the page writes the decrypted bytes by parts, then
// asks to open them. It never names a path; the shell keeps the file in its own temporary folder.
contextBridge.exposeInMainWorld('ximDesktopFiles', {
  version: 1,
  async create (name, size) {
    if (typeof name !== 'string' || !Number.isSafeInteger(size) || size < 0)
      throw new Error('Invalid desktop file request')
    const token = await ipcRenderer.invoke('xim:file:create', { name, size })
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token))
      throw new Error('Invalid desktop file response')
    return token
  },
  write: (token, bytes) => {
    if (!(bytes instanceof Uint8Array))
      return Promise.reject(new Error('Invalid desktop file data'))
    return ipcRenderer.invoke('xim:file:write', { token, bytes })
  },
  open: token => ipcRenderer.invoke('xim:file:open', token),
  discard: token => ipcRenderer.invoke('xim:file:discard', token),
})
