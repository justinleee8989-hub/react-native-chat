const { execFile } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

/**
 * XIM desktop self-update (main process). electron-updater reads the generic feed the chat API
 * serves (<chat>/app_update/desktop/<channel>/latest-mac.yml), downloads the new build in the
 * background and installs it when the app quits; the window is told when one is ready so the
 * person can restart now. macOS installs a downloaded build only when it is signed by the same
 * Developer ID as the running app, so an app without a Developer ID signature cannot update
 * itself: it says "unsupported" and the window falls back to the "download the new version"
 * prompt (the server's version table, platform "mac").
 *
 * The state crosses to the window over IPC (see preload-updates.cjs), only to the app's own
 * top-level page (app://xim).
 */

const checkEveryMs = 4 * 60 * 60 * 1000
const firstCheckDelayMs = 15 * 1000

/** Same rule as the shell's origin.cjs: the app's own page, app://xim, nothing else. */
function isAppURL (value) {
  try {
    const url = new URL(value)
    return url.protocol === 'app:' && url.hostname === 'xim' && !url.port && !url.username && !url.password
  } catch {
    return false
  }
}

/** The .app bundle of the running executable (…/XIM.app/Contents/MacOS/XIM). */
function appBundle (execPath) {
  return path.resolve(execPath, '..', '..', '..')
}

/** Whether the running app carries a valid Developer ID Application signature. */
function signedByDeveloperID (bundle, run = execFile) {
  return new Promise(resolve => {
    run('/usr/bin/codesign', ['--verify', '--strict', bundle], verifyError => {
      if (verifyError)
        return resolve(false)
      run('/usr/bin/codesign', ['-dvv', bundle], (error, stdout, stderr) => {
        resolve(!error && /^Authority=Developer ID Application: /m.test(String(stderr) + String(stdout)))
      })
    })
  })
}

/** The feed URL the build was made with: a https (or local http) URL ending in /. */
function validFeedURL (value) {
  try {
    const url = new URL(value)
    const local = url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    return (url.protocol === 'https:' || local) && !url.username && !url.password && !url.search && !url.hash && url.pathname.endsWith('/')
  } catch {
    return false
  }
}

/** electron-updater's config file for the generic feed; returns its path. */
function writeUpdateConfig (directory, feedURL, write = fs.writeFileSync) {
  const file = path.join(directory, 'xim-app-update.yml')
  write(file, `provider: generic\nurl: ${JSON.stringify(feedURL)}\nupdaterCacheDirName: xim-desktop-updater\n`)
  return file
}

/**
 * Wires the updater. `updater` is electron-updater's autoUpdater; `feedURL` comes from the
 * app's package.json (ximUpdates.url), written by the release script.
 */
function installUpdates ({ electron, updater, feedURL, platform = process.platform, defaultApp = process.defaultApp === true, isSigned = () => signedByDeveloperID(appBundle(process.execPath)), timers = { setTimeout, setInterval, clearTimeout, clearInterval } }) {
  const { app, ipcMain, BrowserWindow } = electron
  let state = { status: 'idle' }
  let supported = false
  let interval
  let first

  const send = () => {
    for (const win of BrowserWindow.getAllWindows()) {
      const contents = win.webContents
      if (!win.isDestroyed() && contents && !contents.isDestroyed() && isAppURL(contents.getURL()))
        contents.send('xim:updates:state', state)
    }
  }
  const set = next => {
    state = next
    send()
  }
  const fromApp = event => !!event?.senderFrame && event.senderFrame === event.sender?.mainFrame && isAppURL(event.senderFrame.url)

  ipcMain.handle('xim:updates:get', event => fromApp(event) ? state : null)
  ipcMain.handle('xim:updates:restart', event => {
    if (!fromApp(event) || state.status !== 'downloaded')
      return false
    // Quits, installs, and starts the new build.
    updater.quitAndInstall(false, true)
    return true
  })
  // The person asked from the About page. Resolves once the check is done (a found build then
  // downloads in the background); failed when the feed could not be read.
  ipcMain.handle('xim:updates:check', async event => {
    if (!fromApp(event))
      return null
    // Not before the startup checks have said whether this app can update itself.
    await ready
    if (!supported || ['checking', 'downloading', 'downloaded'].includes(state.status))
      return state
    try {
      await updater.checkForUpdates()
    } catch {
      return { ...state, failed: true }
    }
    return state.error ? { ...state, failed: true } : state
  })

  const ready = (async () => {
    // A real build, not `electron .` in development. app.isPackaged is not used: it only looks at
    // the executable's name, and a bundle that keeps Electron's (Contents/MacOS/Electron) counts as
    // unpackaged though it is a signed app.
    if (platform !== 'darwin' || defaultApp || !validFeedURL(feedURL) || !(await isSigned())) {
      set({ status: 'unsupported', version: app.getVersion() })
      return
    }
    // electron-updater skips unpackaged apps by the same name test, and then reads its config
    // (feed, download cache name) from a file instead of the signed bundle's app-update.yml:
    // keep one in userData.
    supported = true
    updater.forceDevUpdateConfig = !app.isPackaged
    updater.updateConfigPath = writeUpdateConfig(app.getPath('userData'), feedURL)
    updater.autoDownload = true
    updater.autoInstallOnAppQuit = true
    updater.allowDowngrade = false
    updater.allowPrerelease = false
    updater.setFeedURL({ provider: 'generic', url: feedURL })
    updater.on('checking-for-update', () => {
      if (state.status !== 'downloaded')
        set({ status: 'checking' })
    })
    updater.on('update-not-available', () => {
      if (state.status !== 'downloaded')
        set({ status: 'idle' })
    })
    updater.on('update-available', info => set({ status: 'downloading', version: String(info?.version ?? '') }))
    updater.on('update-downloaded', info => set({ status: 'downloaded', version: String(info?.version ?? '') }))
    updater.on('error', error => {
      // Offline, the feed is gone, or the build failed its checks: try again at the next check.
      if (state.status !== 'downloaded')
        set({ status: 'idle', error: String(error?.message ?? error).slice(0, 200) })
    })
    const check = () => {
      if (state.status === 'downloaded' || state.status === 'downloading')
        return
      updater.checkForUpdates().catch(() => {})
    }
    first = timers.setTimeout(check, firstCheckDelayMs)
    interval = timers.setInterval(check, checkEveryMs)
  })()

  app.on('before-quit', () => {
    timers.clearTimeout(first)
    timers.clearInterval(interval)
  })
  return { ready, state: () => state }
}

module.exports = { appBundle, checkEveryMs, installUpdates, isAppURL, signedByDeveloperID, validFeedURL, writeUpdateConfig }
