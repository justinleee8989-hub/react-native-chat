const { randomBytes } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')
const { isTrustedAppFrame } = require('../origin.cjs')
const { opensDirectly, quarantine } = require('./open-policy.cjs')

const createChannel = 'xim:file:create'
const writeChannel = 'xim:file:write'
const openChannel = 'xim:file:open'
const discardChannel = 'xim:file:discard'
const maxSize = 4 * 1024 * 1024 * 1024
const maxChunk = 65536

/** A file name for the disk: no folders, control characters or reserved marks, at most 200 characters. */
function safeFileName (name) {
  const base = String(name ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_').trim()
  const kept = base.replace(/^\.+/, '').slice(-200)
  return kept || 'file'
}

/**
 * 打开 a received file: the page decrypts it into a file this shell writes in its own temporary folder,
 * then hands it to the file's default app. The page never names a path; the folder is emptied when
 * the shell starts and quits, since the opening app reads the file after this call returns.
 */
function installFileOpen ({ app, ipcMain, shell, isTrustedWebContents, platform = process.platform }) {
  const root = path.join(app.getPath('temp'), 'xim-open')
  const leases = new Map()
  let active = true
  const cleared = fs.rm(root, { recursive: true, force: true }).catch(() => {})
  const validate = event => {
    if (!active || !isTrustedAppFrame(event.sender, event.senderFrame, isTrustedWebContents))
      throw new Error('Untrusted desktop file caller')
  }
  const lease = (event, token) => {
    validate(event)
    const item = typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? leases.get(token) : undefined
    if (!item || item.sender !== event.sender)
      throw new Error('Desktop file is unavailable')
    return item
  }
  // The lease ends: no more writes, and the file is closed.
  const release = async item => {
    leases.delete(item.token)
    item.sender.removeListener('destroyed', item.drop)
    await item.handle.close()
  }
  const discard = async item => {
    if (leases.get(item.token) !== item)
      return
    await release(item).catch(() => {})
    await fs.rm(item.folder, { recursive: true, force: true }).catch(() => {})
  }
  ipcMain.handle(createChannel, async (event, request) => {
    validate(event)
    if (!request || Object.keys(request).sort().join(',') !== 'name,size' || typeof request.name !== 'string'
      || !Number.isSafeInteger(request.size) || request.size < 0 || request.size > maxSize || leases.size >= 8)
      throw new Error('Invalid desktop file request')
    await cleared
    const token = randomBytes(32).toString('hex')
    const folder = path.join(root, token)
    await fs.mkdir(folder, { recursive: true, mode: 0o700 })
    const file = path.join(folder, safeFileName(request.name))
    const handle = await fs.open(file, 'wx', 0o600)
    const item = { token, folder, file, handle, size: request.size, written: 0, sender: event.sender }
    item.drop = () => void discard(item)
    event.sender.once('destroyed', item.drop)
    leases.set(token, item)
    // Marked as downloaded while still writable (Gatekeeper checks it if it is started from Finder).
    if (platform === 'darwin')
      await quarantine(file)
    return token
  })
  ipcMain.handle(writeChannel, async (event, request) => {
    const item = lease(event, request?.token)
    const bytes = request.bytes
    if (!(bytes instanceof Uint8Array) || bytes.byteLength < 1 || bytes.byteLength > maxChunk || bytes.byteLength > item.size - item.written) {
      await discard(item)
      throw new Error('Invalid desktop file data')
    }
    try {
      await item.handle.write(bytes)
      item.written += bytes.byteLength
    } catch {
      await discard(item)
      throw new Error('Desktop file could not be written')
    } finally {
      bytes.fill(0)
    }
  })
  ipcMain.handle(openChannel, async (event, token) => {
    const item = lease(event, token)
    if (item.written !== item.size) {
      await discard(item)
      throw new Error('Desktop file is incomplete')
    }
    await release(item)
    // Read-only, so an app that opens it does not save changes into the temporary folder unnoticed.
    await fs.chmod(item.file, 0o400).catch(() => {})
    // Programs, scripts, links and archives are not started from a chat: shown in their folder.
    if (!opensDirectly(item.file)) {
      shell.showItemInFolder(item.file)
      return 'revealed'
    }
    const failure = await shell.openPath(item.file)
    if (failure)
      throw new Error('No app opens this file')
    return 'opened'
  })
  ipcMain.handle(discardChannel, async (event, token) => {
    await discard(lease(event, token))
  })
  return {
    async dispose () {
      active = false
      ipcMain.removeHandler(createChannel)
      ipcMain.removeHandler(writeChannel)
      ipcMain.removeHandler(openChannel)
      ipcMain.removeHandler(discardChannel)
      await Promise.all([...leases.values()].map(discard))
      await fs.rm(root, { recursive: true, force: true }).catch(() => {})
    },
  }
}

module.exports = { installFileOpen, safeFileName }
