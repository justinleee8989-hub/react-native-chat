const path = require('node:path')
const { isTrustedAppFrame } = require('../origin.cjs')
const { createKeyring, validScope } = require('./keyring.cjs')

const channel = 'xim:e2ee:device-key'
const removeChannel = 'xim:e2ee:remove-device-key'

function installEncryptionKeyring ({ app, ipcMain, safeStorage, isTrustedWebContents, platform = process.platform }) {
  if (!app.isReady() || !['darwin', 'win32'].includes(platform))
    throw new Error('The desktop keyring requires a ready macOS or Windows application')
  // safeStorage wraps the key with the Keychain on macOS and DPAPI on Windows (a key kept in
  // userData's Local State, readable only by the same Windows user).
  const keyring = createKeyring({ directory: path.join(app.getPath('userData'), 'xim-e2ee-keyring'), safeStorage, platform })
  let active = true
  const validateSender = event => {
    if (!active || !isTrustedAppFrame(event.sender, event.senderFrame, isTrustedWebContents))
      throw new Error('Untrusted desktop encryption caller')
  }
  ipcMain.handle(channel, async (event, request) => {
    validateSender(event)
    if (!request || !validScope(request.scope) || typeof request.existingState !== 'boolean')
      throw new Error('Invalid desktop encryption request')
    let key
    try {
      key = await keyring.readOrCreate(request.scope, request.existingState)
      // Keychain may have shown a dialog while this window navigated or closed.
      validateSender(event)
      return Uint8Array.from(key)
    } catch {
      // IPC errors must not contain paths, Keychain data, envelope contents or keys.
      throw new Error('Desktop encryption key is unavailable')
    } finally {
      key?.fill(0)
    }
  })
  ipcMain.handle(removeChannel, async (event, request) => {
    validateSender(event)
    if (!request || !validScope(request.scope) || Object.keys(request).length !== 1)
      throw new Error('Invalid desktop encryption request')
    try {
      await keyring.remove(request.scope)
      validateSender(event)
    } catch {
      throw new Error('Desktop encryption key removal failed')
    }
  })
  return () => {
    active = false
    ipcMain.removeHandler(channel)
    ipcMain.removeHandler(removeChannel)
  }
}

module.exports = { installEncryptionKeyring }
