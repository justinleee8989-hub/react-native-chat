const fs = require('node:fs/promises')
const path = require('node:path')
const { contentSecurityPolicy } = require('./csp.cjs')
const { installFileOpen } = require('./e2ee/file-open-ipc.cjs')
const { installEncryptedMedia } = require('./e2ee/media-ipc.cjs')
const { installEncryptionKeyring } = require('./e2ee/ipc.cjs')
const { externalURL, isLocalAppURL } = require('./origin.cjs')
const { createAppProtocol } = require('./protocol.cjs')
const { refuseDebugging } = require('./debug-switches.cjs')

const allowedPermissions = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen'])
/**
 * The window's colour until the page draws: the app's own background (`ui/tokens.ts` bg), light or
 * dark as the Mac is. The page has no background of its own before its code runs, so a window
 * without this showed white for a moment at every start, then the app.
 */
const pageBackground = { light: '#F4F4F6', dark: '#0B0B0D' }

/**
 * The page's policy from the servers stage.cjs recorded in package.json (ximConnect). Without
 * them the page reaches no server at all, rather than every server.
 */
async function pagePolicy (directory) {
  const metadata = await fs.readFile(path.join(directory, 'package.json'), 'utf8').then(JSON.parse, () => ({}))
  return contentSecurityPolicy({ connect: Array.isArray(metadata?.ximConnect) ? metadata.ximConnect : [] })
}

function startDesktopShell (electron, { directory = __dirname, platform = process.platform } = {}) {
  const { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, safeStorage, session, shell } = electron
  // Started with a debugger attached: quit before any window, key or session exists.
  if (refuseDebugging(app))
    return { ready: new Promise(() => {}) }
  const windows = new Set()
  let media
  let disposeKeyring
  let files
  let quitting = false
  const trusted = contents => !!contents && !contents.isDestroyed() && [...windows].some(win => !win.isDestroyed() && win.webContents === contents)
  const openExternal = value => {
    const url = externalURL(value)
    if (url)
      void shell.openExternal(url).catch(() => {})
  }
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ])
  app.userAgentFallback = `${app.userAgentFallback} XIM-Desktop/${app.getVersion()}`

  function createWindow () {
    const win = new BrowserWindow({
      width: 1200, height: 800, minWidth: 800, minHeight: 560, title: 'XIM',
      backgroundColor: nativeTheme?.shouldUseDarkColors ? pageBackground.dark : pageBackground.light,
      webPreferences: {
        contextIsolation: true, sandbox: true, nodeIntegration: false,
        webviewTag: false, preload: path.join(directory, 'e2ee/preload.cjs'),
      },
    })
    windows.add(win)
    win.on('closed', () => windows.delete(win))
    win.webContents.setWindowOpenHandler(({ url }) => {
      openExternal(url)
      return { action: 'deny' }
    })
    win.webContents.on('will-navigate', (event, url) => {
      if (!isLocalAppURL(url)) {
        event.preventDefault()
        openExternal(url)
      }
    })
    win.webContents.on('will-redirect', (event, url) => {
      if (!isLocalAppURL(url))
        event.preventDefault()
    })
    win.webContents.on('will-attach-webview', event => event.preventDefault())
    // A navigation that starts before the first page finishes loading (a reload, the app moving
    // to another page) aborts that load; the window still shows XIM, so this is not a failure.
    void win.loadURL('app://xim/').catch(error => {
      if (!quitting && error?.code !== 'ERR_ABORTED')
        dialog.showErrorBox('XIM', 'XIM could not open. Please reopen the app.')
    })
    return win
  }
  const permissionAllowed = (contents, permission, url, details) => trusted(contents)
    && isLocalAppURL(contents.getURL()) && isLocalAppURL(url)
    && details?.isMainFrame === true && allowedPermissions.has(permission)
  const ready = app.whenReady().then(async () => {
    if (platform !== 'darwin')
      throw new Error('This desktop entry is configured for macOS')
    const policy = await pagePolicy(directory)
    const handler = await createAppProtocol(path.join(directory, 'web'), (url, options) => net.fetch(url, options), { policy })
    media = installEncryptedMedia({ ipcMain, isTrustedWebContents: trusted })
    protocol.handle('app', request => media?.handle(request) ?? handler(request))
    disposeKeyring = installEncryptionKeyring({ app, ipcMain, safeStorage, isTrustedWebContents: trusted, platform })
    files = installFileOpen({ app, ipcMain, shell, isTrustedWebContents: trusted, platform })
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
      callback(permissionAllowed(contents, permission, details?.requestingUrl, details))
    })
    session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) => permissionAllowed(contents, permission, details?.requestingUrl ?? origin, details))
    createWindow()
    app.on('activate', () => {
      if (!quitting && windows.size === 0)
        createWindow()
    })
  }).catch(() => {
    dialog.showErrorBox('XIM', 'XIM could not start. Please reinstall the app.')
    app.quit()
  })
  app.on('before-quit', () => {
    quitting = true
    media?.dispose()
    media = undefined
    disposeKeyring?.()
    disposeKeyring = undefined
    void files?.dispose()
    files = undefined
  })
  app.on('window-all-closed', () => {
    if (platform !== 'darwin')
      app.quit()
  })
  return { ready }
}

module.exports = { startDesktopShell }
