const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const { supportedPlatforms: platforms } = require('../desktop/platforms.cjs')
const { installUpdates, isAppURL, signedByDeveloperID, validFeedURL, writeUpdateConfig } = require('./updater.cjs')

const feed = 'https://chat.example.com/app_update/desktop/production/'

function fakeElectron ({ packaged = true } = {}) {
  const handlers = new Map()
  const sent = []
  const app = Object.assign(new EventEmitter(), { isPackaged: packaged, getVersion: () => '1.0.0', getPath: () => require('node:os').tmpdir() })
  const mainFrame = { url: 'app://xim/' }
  const win = { isDestroyed: () => false, webContents: { isDestroyed: () => false, getURL: () => 'app://xim/chats', send: (channel, state) => sent.push([channel, state]), mainFrame } }
  const other = { isDestroyed: () => false, webContents: { isDestroyed: () => false, getURL: () => 'https://evil.example/', send: () => assert.fail('sent to a foreign page'), mainFrame: {} } }
  return {
    electron: { app, ipcMain: { handle: (name, fn) => handlers.set(name, fn) }, BrowserWindow: { getAllWindows: () => [win, other] } },
    invoke: (name, frame = mainFrame) => handlers.get(name)({ sender: { mainFrame }, senderFrame: frame }),
    sent,
  }
}

function fakeUpdater () {
  const updater = new EventEmitter()
  updater.checks = 0
  updater.installs = 0
  updater.setFeedURL = options => { updater.feed = options }
  updater.checkForUpdates = async () => { updater.checks++ }
  updater.quitAndInstall = () => { updater.installs++ }
  return updater
}

const timers = { setTimeout: fn => { fn(); return 1 }, setInterval: () => 2, clearTimeout () {}, clearInterval () {} }

test('only the app page and https (or local) feeds count', () => {
  assert.ok(isAppURL('app://xim/chats/1'))
  assert.ok(!isAppURL('app://other/') && !isAppURL('https://xim/') && !isAppURL('nonsense'))
  assert.ok(validFeedURL(feed) && validFeedURL('http://127.0.0.1:10008/app_update/desktop/qa/'))
  assert.ok(!validFeedURL('http://chat.example.com/app_update/desktop/production/'))
  assert.ok(!validFeedURL('https://chat.example.com/app_update/desktop/production'))
  assert.ok(!validFeedURL(undefined))
})

test('a Developer ID signature is what counts', async () => {
  const run = (verify, details) => (_cmd, args, cb) => args[0] === '--verify' ? cb(verify) : cb(null, '', details)
  assert.equal(await signedByDeveloperID('/A.app', run(null, 'Authority=Developer ID Application: X (T)\n')), true)
  assert.equal(await signedByDeveloperID('/A.app', run(null, 'Authority=Apple Development: X (T)\n')), false)
  assert.equal(await signedByDeveloperID('/A.app', run(new Error('invalid'), '')), false)
})

test('an unsigned app, or one run in development, says unsupported and never checks', async () => {
  for (const [defaultApp, signed] of [[false, false], [true, true]]) {
    const { electron, sent, invoke } = fakeElectron()
    const updater = fakeUpdater()
    await installUpdates({ electron, updater, platforms, feedURL: feed, platform: 'darwin', defaultApp, isSigned: async () => signed, timers }).ready
    assert.deepEqual(sent.at(-1), ['xim:updates:state', { status: 'unsupported', version: '1.0.0' }])
    assert.equal(updater.checks, 0)
    assert.deepEqual(await invoke('xim:updates:get'), { status: 'unsupported', version: '1.0.0' })
    assert.deepEqual(await invoke('xim:updates:check'), { status: 'unsupported', version: '1.0.0' })
    assert.equal(updater.checks, 0, 'checking by hand does not check either')
  }
})

test('a signed app checks the feed, tells the page when a build is ready, and restarts on request', async () => {
  // Executable still named Electron: isPackaged is false, yet it is a signed build.
  const { electron, sent, invoke } = fakeElectron({ packaged: false })
  const updater = fakeUpdater()
  await installUpdates({ electron, updater, platforms, feedURL: feed, platform: 'darwin', defaultApp: false, isSigned: async () => true, timers }).ready
  assert.equal(updater.forceDevUpdateConfig, true)
  assert.match(require('node:fs').readFileSync(updater.updateConfigPath, 'utf8'), /^provider: generic\nurl: "https:\/\/chat\.example\.com\/app_update\/desktop\/production\/"\n/)
  assert.deepEqual(updater.feed, { provider: 'generic', url: feed })
  assert.equal(updater.checks, 1)
  assert.equal(updater.autoInstallOnAppQuit, true)
  assert.equal(await invoke('xim:updates:restart'), false, 'nothing to install yet')
  updater.emit('update-available', { version: '1.0.1' })
  updater.emit('update-downloaded', { version: '1.0.1' })
  assert.deepEqual(sent.at(-1), ['xim:updates:state', { status: 'downloaded', version: '1.0.1' }])
  // A later failed check does not take the ready build away.
  updater.emit('error', new Error('offline'))
  assert.equal((await invoke('xim:updates:get')).status, 'downloaded')
  assert.equal(await invoke('xim:updates:restart', { url: 'app://xim/', other: true }), false, 'a subframe cannot restart')
  assert.equal(await invoke('xim:updates:restart'), true)
  assert.equal(updater.installs, 1)
})

test('checking by hand: up to date, offline, or found', async () => {
  const { electron, invoke } = fakeElectron()
  const updater = fakeUpdater()
  const quiet = { ...timers, setTimeout: () => 1 }
  await installUpdates({ electron, updater, platforms, feedURL: feed, platform: 'darwin', defaultApp: false, isSigned: async () => true, timers: quiet }).ready
  updater.checkForUpdates = async () => {
    updater.checks++
    updater.emit('checking-for-update')
    updater.emit('update-not-available')
  }
  assert.deepEqual(await invoke('xim:updates:check'), { status: 'idle' })
  updater.checkForUpdates = async () => {
    updater.emit('checking-for-update')
    updater.emit('error', new Error('offline'))
  }
  assert.equal((await invoke('xim:updates:check')).failed, true)
  updater.checkForUpdates = async () => {
    updater.emit('checking-for-update')
    updater.emit('update-available', { version: '1.0.1' })
  }
  assert.deepEqual(await invoke('xim:updates:check'), { status: 'downloading', version: '1.0.1' })
  assert.deepEqual(await invoke('xim:updates:check'), { status: 'downloading', version: '1.0.1' }, 'no second check while one downloads')
  assert.equal(await invoke('xim:updates:check', { url: 'https://evil.example/' }), null, 'only the app page')
})

test('checking by hand right after launch waits for the signature check', async () => {
  const { electron, invoke } = fakeElectron()
  const updater = fakeUpdater()
  let signed
  const isSigned = () => new Promise(resolve => { signed = resolve })
  const installed = installUpdates({ electron, updater, platforms, feedURL: feed, platform: 'darwin', defaultApp: false, isSigned, timers: { ...timers, setTimeout: () => 1 } })
  const asked = invoke('xim:updates:check')
  signed(true)
  await installed.ready
  await asked
  assert.equal(updater.checks, 1, 'the check ran once the app was known to update itself')
})

const { commonName, signedByPublisher, validPublisherName } = require('./updater.cjs')

test('Windows: an unsigned build, or one that names no publisher, says unsupported and never checks', async () => {
  for (const [publisherName, signed] of [[undefined, true], ['Forge Lab Ltd', false]]) {
    const { electron, sent } = fakeElectron()
    const updater = fakeUpdater()
    let asked = false
    await installUpdates({ electron, updater, platforms, feedURL: feed, publisherName, platform: 'win32', defaultApp: false, isSigned: async () => { asked = true; return signed }, timers }).ready
    assert.deepEqual(sent.at(-1), ['xim:updates:state', { status: 'unsupported', version: '1.0.0' }])
    assert.equal(updater.checks, 0)
    assert.equal(asked, publisherName !== undefined, 'no publisher, no signature check')
  }
})

test('Windows: a build signed by its publisher checks the feed and accepts only that publisher\'s installers', async () => {
  const { electron } = fakeElectron()
  const updater = fakeUpdater()
  await installUpdates({ electron, updater, platforms, feedURL: feed, publisherName: 'Forge Lab Ltd', platform: 'win32', defaultApp: false, isSigned: async () => true, timers }).ready
  assert.equal(updater.checks, 1)
  assert.match(require('node:fs').readFileSync(updater.updateConfigPath, 'utf8'), /\npublisherName:\n {2}- "Forge Lab Ltd"\n$/)
})

test('the Mac update config names no Windows publisher', async () => {
  const { electron } = fakeElectron()
  const updater = fakeUpdater()
  await installUpdates({ electron, updater, platforms, feedURL: feed, publisherName: 'Forge Lab Ltd', platform: 'darwin', defaultApp: false, isSigned: async () => true, timers }).ready
  assert.doesNotMatch(require('node:fs').readFileSync(updater.updateConfigPath, 'utf8'), /publisherName/)
})

test('a Windows signature counts when it is valid and from the named publisher', async () => {
  const calls = []
  const run = subject => (cmd, args, options, cb) => { calls.push({ cmd, args, options }); cb(null, subject + '\r\n', '') }
  assert.equal(await signedByPublisher('C:\\XIM\\XIM.exe', 'Forge Lab Ltd', run('CN=Forge Lab Ltd, O=Forge Lab Ltd, C=CN')), true)
  assert.equal(await signedByPublisher('C:\\XIM\\XIM.exe', 'Forge Lab Ltd', run('CN=Someone Else, O=Forge Lab Ltd')), false)
  assert.equal(await signedByPublisher('C:\\XIM\\XIM.exe', 'Forge Lab Ltd', run('')), false, 'not Valid: nothing printed')
  assert.equal(await signedByPublisher('C:\\XIM\\XIM.exe', 'Forge Lab Ltd', (_c, _a, _o, cb) => cb(new Error('no powershell'))), false)
  assert.equal(await signedByPublisher('C:\\XIM\\XIM.exe', undefined, run('CN=x')), false)
  assert.equal(calls[0].options.env.XIM_EXE, 'C:\\XIM\\XIM.exe')
  assert.equal(calls[0].args.join(' ').includes('XIM.exe'), false, 'the path is not part of the script')
  assert.equal(commonName('CN="Forge, Lab", O=X'), 'Forge, Lab')
  assert.ok(validPublisherName('Forge Lab Ltd') && !validPublisherName(' x') && !validPublisherName('a"b') && !validPublisherName(''))
})

test('another system says unsupported and never checks', async () => {
  const { electron, sent } = fakeElectron()
  const updater = fakeUpdater()
  await installUpdates({ electron, updater, platforms, feedURL: feed, platform: 'linux', defaultApp: false, isSigned: async () => true, timers }).ready
  assert.deepEqual(sent.at(-1), ['xim:updates:state', { status: 'unsupported', version: '1.0.0' }])
  assert.equal(updater.checks, 0)
})

test('the update config names the feed, and a publisher only when given one', () => {
  const written = []
  const write = (file, text) => written.push([file, text])
  assert.equal(writeUpdateConfig('/data', feed, { write }), '/data/xim-app-update.yml')
  assert.equal(written[0][1], `provider: generic\nurl: "${feed}"\nupdaterCacheDirName: xim-desktop-updater\n`)
  writeUpdateConfig('/data', feed, { write, publisherName: 'Forge Lab Ltd' })
  assert.match(written[1][1], /\npublisherName:\n {2}- "Forge Lab Ltd"\n$/)
})
