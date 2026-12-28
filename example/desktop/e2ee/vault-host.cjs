const path = require('node:path')
const { isTrustedAppFrame } = require('../origin.cjs')
const { supportedPlatforms } = require('../platforms.cjs')
const { createKeyring, validScope } = require('./keyring.cjs')

const channel = 'xim:vault'
// The failure tags the page sees ('Invalid', 'Declined', 'Keyring', and the vault's own such as
// 'Request:<code>', vault-service.cjs) are matched by name in
// features/im/infrastructure/e2ee/desktop-vault/errors.ts: change both together.
// The page's requests, as the vault accepts them (features/im/infrastructure/e2ee/desktop-vault/vault.ts;
// vault-parity.test.mjs checks the two agree).
const methods = new Set([
  'keys.generateKey', 'keys.generateSecret', 'keys.publicKey', 'keys.signingPublic', 'keys.signSessionApproval', 'keys.wrapGroupKey', 'keys.unwrapGroupKey',
  'keys.encryptMessage', 'keys.decryptMessage', 'keys.callKey', 'keys.accountPublic', 'keys.newAccount', 'keys.sealSecrets', 'keys.openSecrets',
  'keys.rotateAek', 'keys.signAek', 'keys.verifyAek', 'keys.certifyDevice', 'keys.verifyDevice', 'keys.signDeviceRevocation', 'keys.verifyDeviceRevocation',
  'keys.pairingBegin', 'keys.pairingInspect', 'keys.pairingApprove', 'keys.pairingFinish', 'keys.revealRecoveryCode', 'keys.groupKeyCommitment',
  'account.exists', 'account.read', 'account.write', 'account.clear', 'seal', 'open', 'groups.seal', 'groups.open', 'groups.create', 'groups.share', 'removeScope',
])

/** The system dialog for a vault confirmation; its words come from here, never from the page. */
function confirmation (request, chinese) {
  const device = typeof request?.device === 'string' ? request.device.slice(0, 80) : ''
  const zh = {
    pairing: ['把你的加密账户交给另一台设备？', `设备编号：${device}\n只有你刚在自己的新设备上发起登录，并且已经核对过两边的 6 位码，才点「允许」。否则请点「取消」。`],
    signIn: ['允许这台电脑登录你的 XIM 账号？', '只有你刚在这台电脑上输入密码登录时，才点「允许」。'],
    recoveryCode: ['显示恢复码？', '恢复码能在你的所有设备都丢失时找回加密账户。请确认身边没有其他人看着屏幕。'],
    revokeDevice: ['移除这台设备？', `设备编号：${device}\n移除后它不能再读取新的消息。`],
  }
  const en = {
    pairing: ['Give your encryption account to another device?', `Device: ${device}\nAllow only if you just started signing in on your own new device and checked that both 6-digit codes match. Otherwise choose Cancel.`],
    signIn: ['Let this computer sign in to your XIM account?', 'Allow only if you just entered your password on this computer.'],
    recoveryCode: ['Show the recovery code?', 'The recovery code brings your encryption account back if every device is lost. Make sure nobody else can see the screen.'],
    revokeDevice: ['Remove this device?', `Device: ${device}\nOnce removed it cannot read new messages.`],
  }
  const words = (chinese ? zh : en)[request?.kind]
  if (!words)
    return undefined
  return { type: 'warning', message: words[0], detail: words[1], buttons: chinese ? ['取消', '允许'] : ['Cancel', 'Allow'], defaultId: 0, cancelId: 0, noLink: true }
}

/**
 * The desktop key vault (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md): a utility process that holds
 * the root keys and the account secrets; the page reaches it only through `xim:vault`, from the
 * main frame of an XIM window. The root keys stay Keychain-sealed (on Windows DPAPI) on the disk
 * and go only to the vault. Confirmations are system dialogs, shown one at a time.
 *
 * `chat` and `vault` are what stage.cjs recorded (app-metadata.cjs): the only server the vault sends
 * group-key copies to (none: it sends none), and the vault's code and wasm under `directory`.
 * `relaunch` restarts the app; the page may ask for it only after the system keyring failed.
 */
function installKeyVault ({ app, ipcMain, utilityProcess, dialog, safeStorage, isTrustedWebContents, parentWindow, directory, chat, vault, relaunch, platform = process.platform }) {
  if (!app.isReady() || !supportedPlatforms.has(platform))
    throw new Error('The desktop key vault requires a ready macOS or Windows application')
  const keyring = createKeyring({ directory: path.join(app.getPath('userData'), 'xim-e2ee-keyring'), safeStorage, platform })
  const data = path.join(app.getPath('userData'), 'xim-e2ee-vault')
  const chinese = /^zh/i.test(app.getLocale?.() ?? '')
  let active = true
  let child
  let ready
  let next = 1
  const calls = new Map()
  let confirming = Promise.resolve()
  // Electron keeps a failed system keyring read for the rest of the process (seen with a locked
  // macOS keychain: unlocked again, every new read still failed until the app restarted). After one,
  // the page may ask for a restart (`relaunch`); before one it may not.
  let keyringFailed = false
  // What the vault may hear of a failure here: the user declining, the system keyring, or nothing more.
  const failureTag = error => {
    if (error?.message === 'Declined')
      return 'Declined'
    if (error?.code !== 'XIM_KEYRING')
      return 'Invalid'
    keyringFailed = true
    return 'Keyring'
  }

  const answer = (id, work) => {
    Promise.resolve().then(work).then(
      value => {
        child?.postMessage({ type: 'answer', id, ok: true, value })
        if (value instanceof Uint8Array)
          value.fill(0)
      },
      error => child?.postMessage({ type: 'answer', id, ok: false, error: failureTag(error) }))
  }
  const confirm = request => {
    const options = confirmation(request, chinese)
    if (!options)
      return Promise.resolve(false)
    const shown = confirming.then(async () => {
      const win = parentWindow()
      const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
      return response === 1
    })
    confirming = shown.catch(() => false)
    return shown
  }
  const start = () => {
    if (ready)
      return ready
    if (!vault)
      return Promise.reject(new Error('The app has no desktop key vault (package.json ximVault)'))
    const forked = utilityProcess.fork(path.join(directory, 'e2ee/vault-process.mjs'), [], { serviceName: 'XIM Key Vault', stdio: 'ignore' })
    child = forked
    ready = new Promise((resolve, reject) => {
      forked.on('message', message => {
        switch (message?.type) {
          case 'ready':
            return resolve()
          case 'failed':
            return reject(new Error('The desktop key vault could not start'))
          case 'reply': {
            const waiting = calls.get(message.id)
            calls.delete(message.id)
            return waiting?.(message)
          }
          case 'rootKey':
            return answer(message.id, async () => {
              if (!validScope(message.scope) || typeof message.existingState !== 'boolean')
                throw new Error('Invalid')
              const key = await keyring.readOrCreate(message.scope, message.existingState)
              try {
                return Uint8Array.from(key)
              } finally {
                key.fill(0)
              }
            })
          case 'removeRootKey':
            return answer(message.id, () => keyring.remove(message.scope))
          case 'confirm':
            return answer(message.id, () => confirm(message.request))
        }
      })
      forked.on('exit', () => {
        if (child === forked) {
          child = undefined
          ready = undefined
        }
        reject(new Error('The desktop key vault stopped'))
        for (const [id, waiting] of calls) {
          calls.delete(id)
          waiting({ ok: false, error: 'Invalid' })
        }
      })
    })
    ready.catch(() => {})
    forked.postMessage({ type: 'init', module: path.join(directory, vault.module), wasm: path.join(directory, vault.wasm), data, chat })
    return ready
  }

  ipcMain.handle(channel, async (event, request) => {
    if (!active || !isTrustedAppFrame(event.sender, event.senderFrame, isTrustedWebContents))
      throw new Error('Untrusted desktop key vault caller')
    if (request?.method === 'relaunch') {
      if (!keyringFailed)
        return { ok: false, error: 'Invalid' }
      relaunch()
      return { ok: true }
    }
    if (!request || !methods.has(request.method) || !Array.isArray(request.args))
      return { ok: false, error: 'Invalid' }
    try {
      await start()
    } catch {
      return { ok: false, error: 'Invalid' }
    }
    const id = next++
    const reply = await new Promise(resolve => {
      calls.set(id, resolve)
      child.postMessage({ type: 'call', id, method: request.method, args: request.args })
    })
    // The page may have navigated or closed while the user looked at a dialog.
    if (!active || !isTrustedAppFrame(event.sender, event.senderFrame, isTrustedWebContents))
      throw new Error('Untrusted desktop key vault caller')
    return reply.ok ? { ok: true, value: reply.value } : { ok: false, error: typeof reply.error === 'string' ? reply.error : 'Invalid' }
  })
  return () => {
    active = false
    ipcMain.removeHandler(channel)
    child?.kill()
    child = undefined
  }
}

module.exports = { installKeyVault, confirmation, methods }
