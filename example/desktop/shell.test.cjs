const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { startDesktopShell } = require('./shell.cjs')

async function fixture (t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'xim-desktop-window-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  await fs.mkdir(path.join(directory, 'web'))
  await fs.writeFile(path.join(directory, 'web/index.html'), 'XIM')
  const app = Object.assign(new EventEmitter(), {
    userAgentFallback: 'Electron', isReady: () => true, getPath: () => directory,
    getVersion: () => '1.0.0-beta.5', whenReady: async () => {}, quit: () => { state.quit = true },
    setAppUserModelId: id => { state.appUserModelId = id },
    requestSingleInstanceLock: () => state.lock,
  })
  const state = { windows: [], external: [], errors: [], quit: false, handlers: new Map(), lock: true }
  class Window extends EventEmitter {
    constructor (options) {
      super()
      this.options = options
      this.destroyed = false
      this.webContents = Object.assign(new EventEmitter(), {
        mainFrame: { url: '' }, isDestroyed: () => this.destroyed,
        getURL: () => this.webContents.mainFrame.url,
        setWindowOpenHandler: fn => { this.openHandler = fn },
      })
      state.windows.push(this)
    }
    isDestroyed () { return this.destroyed }
    isMinimized () { return !!this.minimized }
    restore () { this.minimized = false }
    focus () { this.focused = true }
    async loadURL (url) { this.webContents.mainFrame.url = url }
  }
  const electron = {
    app, BrowserWindow: Window,
    dialog: { showErrorBox: (...args) => state.errors.push(args) },
    ipcMain: Object.assign(new EventEmitter(), { handle: (channel, handler) => { state.handlers.set(channel, handler) }, removeHandler: channel => { state.handlers.delete(channel) } }),
    nativeTheme: { shouldUseDarkColors: false },
    net: { fetch: async () => new Response('XIM') },
    protocol: {
      registerSchemesAsPrivileged: values => { state.schemes = values },
      handle: (_name, handler) => { state.protocol = handler },
    },
    safeStorage: { isEncryptionAvailable: () => false },
    // The vault process never starts here: the trusted caller gets a failure tag.
    utilityProcess: { fork: () => { throw new Error('no utility process in tests') } },
    session: { defaultSession: {
      setPermissionRequestHandler: fn => { state.permissionRequest = fn },
      setPermissionCheckHandler: fn => { state.permissionCheck = fn },
    } },
    shell: { openExternal: async url => { state.external.push(url) } },
  }
  return { electron, app, state, directory }
}

test('installs an isolated window and key vault handler only for its local main frame', async t => {
  const env = await fixture(t)
  await startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' }).ready
  assert.equal(env.state.errors.length, 0)
  assert.match(env.app.userAgentFallback, /XIM-Desktop\/1.0.0-beta.5/)
  const win = env.state.windows[0]
  assert.deepEqual(win.options.webPreferences, {
    contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: false,
    preload: path.join(env.directory, 'e2ee/preload.cjs'),
  })
  assert.equal(win.options.backgroundColor, '#F4F4F6')
  const event = { sender: win.webContents, senderFrame: win.webContents.mainFrame }
  const handler = env.state.handlers.get('xim:vault')
  const request = { method: 'seal', args: [] }
  await assert.rejects(handler({ ...event, senderFrame: { url: 'app://xim/' } }, request), /Untrusted/)
  assert.deepEqual(await handler(event, request), { ok: false, error: 'Invalid' })
  win.webContents.mainFrame.url = 'https://untrusted.test'
  await assert.rejects(handler(event, request), /Untrusted/)
  win.webContents.mainFrame.url = 'app://xim/'
  env.app.emit('before-quit')
  assert.equal(env.state.handlers.size, 0)
  await assert.rejects(handler(event, request), /Untrusted/)
})

test('restricts permissions to owned local main frames and external navigation to web links', async t => {
  const env = await fixture(t)
  await startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' }).ready
  const win = env.state.windows[0]
  const detail = { isMainFrame: true, requestingUrl: 'app://xim/chats' }
  assert.equal(env.state.permissionCheck(win.webContents, 'media', 'app://xim', detail), true)
  assert.equal(env.state.permissionCheck(win.webContents, 'media', 'app://xim', { ...detail, isMainFrame: false }), false)
  assert.equal(env.state.permissionCheck(null, 'media', 'app://xim', detail), false)
  assert.equal(env.state.permissionCheck(win.webContents, 'fileSystem', 'app://xim', detail), false)
  let allowed
  env.state.permissionRequest(win.webContents, 'media', result => { allowed = result }, { ...detail, requestingUrl: 'https://outside.test' })
  assert.equal(allowed, false)
  let prevented = false
  win.webContents.emit('will-navigate', { preventDefault: () => { prevented = true } }, 'https://example.test/page')
  assert.equal(prevented, true)
  assert.deepEqual(env.state.external, ['https://example.test/page'])
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'mailto:a@example.test', 'https://user:password@example.test'])
    assert.deepEqual(win.openHandler({ url }), { action: 'deny' })
  assert.equal(env.state.external.length, 1)
  prevented = false
  win.webContents.emit('will-redirect', { preventDefault: () => { prevented = true } }, 'https://outside.test')
  assert.equal(prevented, true)
})

test('closing the last Mac window revokes its trust and activation creates a new one', async t => {
  const env = await fixture(t)
  await startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' }).ready
  const old = env.state.windows[0]
  old.destroyed = true
  old.emit('closed')
  env.app.emit('window-all-closed')
  assert.equal(env.state.quit, false)
  env.app.emit('activate')
  assert.equal(env.state.windows.length, 2)
  const event = { sender: old.webContents, senderFrame: old.webContents.mainFrame }
  await assert.rejects(env.state.handlers.get('xim:vault')(event, { method: 'seal', args: [] }), /Untrusted/)
})

test('a first load cut short by another navigation is not reported as a failure to open', async t => {
  const env = await fixture(t)
  const failures = [Object.assign(new Error('ERR_ABORTED (-3) loading app://xim/'), { code: 'ERR_ABORTED', errno: -3 }), Object.assign(new Error('ERR_FILE_NOT_FOUND (-6) loading app://xim/'), { code: 'ERR_FILE_NOT_FOUND', errno: -6 })]
  env.electron.BrowserWindow.prototype.loadURL = async () => { throw failures.shift() }
  const shell = startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' })
  await shell.ready
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(env.state.errors.length, 0)
  env.app.emit('activate')
  env.state.windows[0].destroyed = true
  env.state.windows[0].emit('closed')
  env.app.emit('activate')
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(env.state.errors.length, 1)
  assert.match(env.state.errors[0][1], /could not open/)
})

test('opens the window in the app\'s own background, dark when the Mac is dark', async t => {
  const env = await fixture(t)
  env.electron.nativeTheme.shouldUseDarkColors = true
  await startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' }).ready
  assert.equal(env.state.windows[0].options.backgroundColor, '#0B0B0D')
})

test('serves the page with the policy built from the servers recorded at staging', async t => {
  const env = await fixture(t)
  await fs.writeFile(path.join(env.directory, 'package.json'), JSON.stringify({ ximConnect: ['https://im.example.com', 'wss://im.example.com'] }))
  await startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' }).ready
  const response = await env.state.protocol({ url: 'app://xim/', method: 'GET', headers: new Headers(), destination: 'document' })
  const policy = response.headers.get('Content-Security-Policy')
  assert.match(policy, /script-src 'self' 'wasm-unsafe-eval';/)
  assert.match(policy, /connect-src 'self' blob: data: https:\/\/im\.example\.com wss:\/\/im\.example\.com;/)
})

test('a missing, broken or listless package.json still connects to nothing, and says why without its content', async t => {
  const cases = [
    [null, /could not be read \(ENOENT\)/],
    ['{"ximConnect": ["https://secret.example.com"', /is not valid JSON/],
    ['{"name": "secret-name"}', /no ximConnect list/],
    ['{"ximConnect": "https://secret.example.com"}', /no ximConnect list/],
  ]
  for (const [content, reason] of cases) {
    const env = await fixture(t)
    if (content !== null)
      await fs.writeFile(path.join(env.directory, 'package.json'), content)
    const warn = t.mock.method(console, 'warn', () => {})
    await startDesktopShell(env.electron, { directory: env.directory, platform: 'darwin' }).ready
    const warnings = warn.mock.calls.map(call => call.arguments.join(' '))
    warn.mock.restore()
    assert.equal(warnings.length, 1, String(content))
    assert.match(warnings[0], reason)
    assert.doesNotMatch(warnings[0], /secret/)
    const response = await env.state.protocol({ url: 'app://xim/', method: 'GET', headers: new Headers(), destination: 'document' })
    assert.match(response.headers.get('Content-Security-Policy'), /connect-src 'self' blob: data:;/)
  }
})

test('on Windows: notifications app ID, menu bar out of the way, one process, quits with its window', async t => {
  const env = await fixture(t)
  await startDesktopShell(env.electron, { directory: env.directory, platform: 'win32' }).ready
  assert.equal(env.state.errors.length, 0)
  assert.equal(env.state.appUserModelId, 'com.forgelab.xim.desktop')
  const win = env.state.windows[0]
  assert.equal(win.options.autoHideMenuBar, true)
  assert.ok(env.state.handlers.has('xim:vault'), 'the key vault (DPAPI keyring) is installed')
  win.minimized = true
  env.app.emit('second-instance')
  assert.equal(win.minimized, false)
  assert.equal(win.focused, true)
  assert.equal(env.state.windows.length, 1, 'a second start opens no second window')
  win.destroyed = true
  win.emit('closed')
  env.app.emit('window-all-closed')
  assert.equal(env.state.quit, true)
})

test('a second Windows process hands over to the first and starts nothing', async t => {
  const env = await fixture(t)
  env.state.lock = false
  const shell = startDesktopShell(env.electron, { directory: env.directory, platform: 'win32' })
  assert.equal(env.state.quit, true)
  const settled = await Promise.race([shell.ready.then(() => true), new Promise(resolve => setTimeout(() => resolve(false), 20))])
  assert.equal(settled, false)
  assert.equal(env.state.windows.length, 0)
  assert.equal(env.state.handlers.size, 0)
})

test('the Mac keeps its own window rules and other systems do not start', async t => {
  const mac = await fixture(t)
  await startDesktopShell(mac.electron, { directory: mac.directory, platform: 'darwin' }).ready
  assert.equal(mac.state.appUserModelId, undefined)
  assert.equal('autoHideMenuBar' in mac.state.windows[0].options, false)
  const linux = await fixture(t)
  await startDesktopShell(linux.electron, { directory: linux.directory, platform: 'linux' }).ready
  assert.equal(linux.state.windows.length, 0)
  assert.match(linux.state.errors[0][1], /could not start/)
  assert.equal(linux.state.quit, true)
})
