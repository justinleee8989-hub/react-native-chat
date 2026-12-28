const fs = require('node:fs/promises')
const path = require('node:path')
const { contentSecurityPolicy } = require('./csp.cjs')
const { installFileOpen } = require('./e2ee/file-open-ipc.cjs')
const { installEncryptedMedia } = require('./e2ee/media-ipc.cjs')
const { installKeyVault } = require('./e2ee/vault-host.cjs')
const { externalURL, isLocalAppURL } = require('./origin.cjs')
const { createAppProtocol } = require('./protocol.cjs')
const { refuseDebugging } = require('./debug-switches.cjs')

const allowedPermissions = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'fullscreen'])
/** Where the shell runs: macOS (Keychain) and Windows (DPAPI) back safeStorage for the device keys. */
const supportedPlatforms = new Set(['darwin', 'win32'])
/**
 * Windows shows a notification only for an app whose Start menu shortcut carries this ID; the
 * installer (desktop-updates/package-win.mjs) gives it the same one. Same as the Mac bundle ID.
 */
const windowsAppID = 'com.forgelab.xim.desktop'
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
async function pagePolicy (directory, log = console) {
  let connect = []
  try {
    const metadata = JSON.parse(await fs.readFile(path.join(directory, 'package.json'), 'utf8'))
    if (Array.isArray(metadata?.ximConnect))
      connect = metadata.ximConnect
    else
      log.warn('xim: package.json has no ximConnect list (stage.cjs); the page can reach no server')
  } catch (error) {
    // Still closed: the page connects to nothing rather than anywhere. Only the cause, never the content.
    log.warn(`xim: package.json ${error instanceof SyntaxError ? 'is not valid JSON' : `could not be read (${error.code ?? 'error'})`}; the page can reach no server`)
  }
  return contentSecurityPolicy({ connect })
}

function startDesktopShell (electron, { directory = __dirname, platform = process.platform } = {}) {
  const { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, protocol, safeStorage, session, shell, utilityProcess } = electron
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
  if (platform === 'win32') {
    app.setAppUserModelId(windowsAppID)
    // A second start on Windows is a second process on the same data (keys, databases): hand
    // over to the running one, which comes to the front.
    if (!app.requestSingleInstanceLock()) {
      app.quit()
      // Never settles: nothing (the updater included) starts in a process that is leaving.
      return { ready: new Promise(() => {}) }
    }
    app.on('second-instance', () => {
      const win = [...windows].find(item => !item.isDestroyed())
      if (!win)
        return
      if (win.isMinimized())
        win.restore()
      win.focus()
    })
  }
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
  ])
  app.userAgentFallback = `${app.userAgentFallback} XIM-Desktop/${app.getVersion()}`

  function createWindow () {
    const win = new BrowserWindow({
      width: 1200, height: 800, minWidth: 800, minHeight: 560, title: 'XIM',
      // Windows draws the menu inside the window; it stays a press of Alt away, shortcuts included.
      ...(platform === 'win32' ? { autoHideMenuBar: true } : {}),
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
    if (!supportedPlatforms.has(platform))
      throw new Error('This desktop entry is configured for macOS and Windows')
    const policy = await pagePolicy(directory)
    const handler = await createAppProtocol(path.join(directory, 'web'), (url, options) => net.fetch(url, options), { policy })
    media = installEncryptedMedia({ ipcMain, isTrustedWebContents: trusted })
    protocol.handle('app', request => media?.handle(request) ?? handler(request))
    disposeKeyring = installKeyVault({ app, ipcMain, utilityProcess, dialog, safeStorage, isTrustedWebContents: trusted, directory, platform,
      parentWindow: () => BrowserWindow.getFocusedWindow() ?? [...windows].find(win => !win.isDestroyed()) })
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

module.exports = { startDesktopShell, windowsAppID }
