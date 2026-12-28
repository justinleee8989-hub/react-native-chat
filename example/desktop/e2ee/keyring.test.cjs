const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { createKeyring } = require('./keyring.cjs')
const { installEncryptionKeyring } = require('./ipc.cjs')

async function fixture (t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xim-desktop-keyring-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const wrapping = crypto.randomBytes(32)
  const controls = { available: true, decryptFails: false }
  const safeStorage = {
    isEncryptionAvailable: () => controls.available,
    encryptString (text) {
      const nonce = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', wrapping, nonce)
      const bytes = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return Buffer.concat([nonce, cipher.getAuthTag(), bytes])
    },
    decryptString (envelope) {
      if (controls.decryptFails)
        throw new Error('keychain unavailable')
      const decipher = crypto.createDecipheriv('aes-256-gcm', wrapping, envelope.subarray(0, 12))
      decipher.setAuthTag(envelope.subarray(12, 28))
      return Buffer.concat([decipher.update(envelope.subarray(28)), decipher.final()]).toString('utf8')
    },
  }
  const directory = path.join(root, 'xim-e2ee-keyring')
  return { root, directory, controls, safeStorage, keyring: createKeyring({ directory, safeStorage }) }
}

test('publishes one stable key across concurrent opens and process restart, storing ciphertext only', async t => {
  const env = await fixture(t)
  const scope = 'a'.repeat(64)
  const results = await Promise.all(Array.from({ length: 100 }, () => env.keyring.readOrCreate(scope, false)))
  assert.equal(results[0].length, 32)
  for (const result of results)
    assert.deepEqual(result, results[0])
  const envelope = await fs.readFile(path.join(env.directory, scope + '.key'))
  assert.equal(envelope.includes(results[0]), false)
  assert.equal(envelope.includes(Buffer.from(results[0].toString('base64'))), false)
  const reopened = createKeyring({ directory: env.directory, safeStorage: env.safeStorage })
  assert.deepEqual(await reopened.readOrCreate(scope, true), results[0])
  assert.equal((await fs.stat(path.join(env.directory, scope + '.key'))).mode & 0o777, 0o600)
})

test('never replaces a missing, corrupted, moved or unreadable key for existing state', async t => {
  const env = await fixture(t)
  const first = 'a'.repeat(64)
  const second = 'b'.repeat(64)
  await assert.rejects(env.keyring.readOrCreate(first, true), /missing/)
  await env.keyring.readOrCreate(first, false)
  const filename = path.join(env.directory, first + '.key')
  const original = await fs.readFile(filename)
  env.controls.decryptFails = true
  await assert.rejects(env.keyring.readOrCreate(first, false))
  assert.deepEqual(await fs.readFile(filename), original)
  env.controls.decryptFails = false
  await fs.copyFile(filename, path.join(env.directory, second + '.key'))
  await assert.rejects(env.keyring.readOrCreate(second, false), /envelope/)
  await fs.writeFile(filename, 'invalid')
  await assert.rejects(env.keyring.readOrCreate(first, false))
  assert.equal(await fs.readFile(filename, 'utf8'), 'invalid')
})

test('rejects unavailable encryption, malformed scopes, symlinks and oversized envelopes', async t => {
  const env = await fixture(t)
  env.controls.available = false
  await assert.rejects(env.keyring.readOrCreate('a'.repeat(64), false), /unavailable/)
  env.controls.available = true
  await assert.rejects(env.keyring.readOrCreate('../outside', false), /scope/)
  await fs.mkdir(env.directory)
  const outside = path.join(env.root, 'unrelated')
  await fs.writeFile(outside, 'leave unchanged')
  await fs.symlink(outside, path.join(env.directory, 'a'.repeat(64) + '.key'))
  await assert.rejects(env.keyring.readOrCreate('a'.repeat(64), false))
  assert.equal(await fs.readFile(outside, 'utf8'), 'leave unchanged')
  await fs.writeFile(path.join(env.directory, 'b'.repeat(64) + '.key'), Buffer.alloc(4097))
  await assert.rejects(env.keyring.readOrCreate('b'.repeat(64), false), /envelope/)
})

test('IPC checks the exact app frame and rejects navigation during an asynchronous key read', async t => {
  const env = await fixture(t)
  let handler
  const frame = { url: 'app://xim/chats' }
  const sender = { mainFrame: frame, isDestroyed: () => false }
  const ipcMain = { handle: (name, fn) => { if (name === 'xim:e2ee:device-key') handler = fn }, removeHandler: () => {} }
  const dispose = installEncryptionKeyring({
    app: { isReady: () => true, getPath: () => env.root }, ipcMain,
    safeStorage: env.safeStorage, isTrustedWebContents: value => value === sender, platform: 'darwin',
  })
  t.after(dispose)
  const request = { scope: 'c'.repeat(64), existingState: false }
  await assert.rejects(handler({ sender, senderFrame: { ...frame } }, request), /Untrusted/)
  frame.url = 'https://xim.example.test'
  await assert.rejects(handler({ sender, senderFrame: frame }, request), /Untrusted/)
  frame.url = 'app://xim/'
  const reply = handler({ sender, senderFrame: frame }, request)
  frame.url = 'https://untrusted.example.test'
  await assert.rejects(reply, /unavailable/)
  frame.url = 'app://xim/'
  assert.equal((await handler({ sender, senderFrame: frame }, request)).byteLength, 32)
})


test('does not remove a temporary path that exclusive creation failed to own', async t => {
  const env = await fixture(t)
  const open = fs.open
  let conflictingPath
  t.mock.method(fs, 'open', async function (filename, ...args) {
    if (String(filename).endsWith('.pending')) {
      conflictingPath = filename
      await fs.writeFile(filename, 'preexisting encrypted staging data')
    }
    return open.call(fs, filename, ...args)
  })
  await assert.rejects(env.keyring.readOrCreate('d'.repeat(64), false), { code: 'EEXIST' })
  assert.equal(await fs.readFile(conflictingPath, 'utf8'), 'preexisting encrypted staging data')
})

test('preserves a published key when staging cleanup fails, allowing a later read', async t => {
  const env = await fixture(t)
  const unlink = fs.unlink
  const injected = t.mock.method(fs, 'unlink', async function (filename) {
    if (String(filename).endsWith('.pending'))
      throw Object.assign(new Error('cleanup unavailable'), { code: 'EACCES' })
    return unlink.call(fs, filename)
  })
  const scope = 'e'.repeat(64)
  await assert.rejects(env.keyring.readOrCreate(scope, false), { code: 'EACCES' })
  const envelope = await fs.readFile(path.join(env.directory, scope + '.key'))
  injected.mock.restore()
  const key = await env.keyring.readOrCreate(scope, true)
  assert.equal(key.length, 32)
  assert.deepEqual(await fs.readFile(path.join(env.directory, scope + '.key')), envelope)
  key.fill(0)
})

test('rejects a close failure without replacing the saved key', async t => {
  const env = await fixture(t)
  const scope = 'f'.repeat(64)
  const original = await env.keyring.readOrCreate(scope, false)
  const open = fs.open
  const injected = t.mock.method(fs, 'open', async function (filename, ...args) {
    const handle = await open.call(fs, filename, ...args)
    if (String(filename).endsWith('.key')) {
      const close = handle.close.bind(handle)
      handle.close = async () => {
        await close()
        throw new Error('close failed')
      }
    }
    return handle
  })
  await assert.rejects(env.keyring.readOrCreate(scope, true), /close failed/)
  injected.mock.restore()
  const reopened = await env.keyring.readOrCreate(scope, true)
  assert.deepEqual(reopened, original)
  original.fill(0)
  reopened.fill(0)
})


test('explicit removal deletes only the selected envelope and retries a missing file', async t => {
  const env = await fixture(t)
  const first = 'd'.repeat(64)
  const other = 'e'.repeat(64)
  const removed = await env.keyring.readOrCreate(first, false)
  removed.fill(0)
  const retained = await env.keyring.readOrCreate(other, false)
  await env.keyring.remove(first)
  await env.keyring.remove(first)
  await assert.rejects(env.keyring.readOrCreate(first, true), /missing/)
  assert.deepEqual(await env.keyring.readOrCreate(other, true), retained)
  retained.fill(0)
  await assert.rejects(env.keyring.remove('../outside'), /scope/)
  const outside = path.join(env.root, 'untouched')
  await fs.writeFile(outside, 'retained')
  await fs.symlink(outside, path.join(env.directory, first + '.key'))
  await assert.rejects(env.keyring.remove(first), /envelope/)
  assert.equal(await fs.readFile(outside, 'utf8'), 'retained')
})

test('archive removal IPC requires the trusted main app frame and exact scoped request', async t => {
  const env = await fixture(t)
  const handlers = new Map()
  const frame = { url: 'app://xim/settings' }
  const sender = { mainFrame: frame, isDestroyed: () => false }
  const dispose = installEncryptionKeyring({
    app: { isReady: () => true, getPath: () => env.root },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) },
    safeStorage: env.safeStorage, isTrustedWebContents: value => value === sender, platform: 'darwin',
  })
  t.after(dispose)
  const remove = handlers.get('xim:e2ee:remove-device-key')
  const scope = 'f'.repeat(64)
  await env.keyring.readOrCreate(scope, false)
  await assert.rejects(remove({ sender, senderFrame: { ...frame } }, { scope }), /Untrusted/)
  await assert.rejects(remove({ sender, senderFrame: frame }, { scope, all: true }), /Invalid/)
  await remove({ sender, senderFrame: frame }, { scope })
  await assert.rejects(env.keyring.readOrCreate(scope, true), /missing/)
  dispose()
  assert.equal(handlers.size, 0)
})

test('on Windows the key survives a restart and removal works without flushing the folder', async t => {
  const env = await fixture(t)
  const opened = []
  const open = fs.open
  fs.open = (file, ...rest) => {
    opened.push(file)
    return open(file, ...rest)
  }
  t.after(() => { fs.open = open })
  const keyring = createKeyring({ directory: env.directory, safeStorage: env.safeStorage, platform: 'win32' })
  const scope = 'd'.repeat(64)
  const key = await keyring.readOrCreate(scope, false)
  const reopened = createKeyring({ directory: env.directory, safeStorage: env.safeStorage, platform: 'win32' })
  assert.deepEqual(await reopened.readOrCreate(scope, true), key)
  await reopened.remove(scope)
  await assert.rejects(reopened.readOrCreate(scope, true), /missing/)
  // Windows cannot open a folder to flush it (EPERM).
  assert.equal(opened.includes(env.directory), false)
})

test('the keyring IPC runs on macOS and Windows only', async t => {
  const env = await fixture(t)
  const app = { isReady: () => true, getPath: () => env.root }
  const ipcMain = { handle () {}, removeHandler () {} }
  const install = platform => installEncryptionKeyring({ app, ipcMain, safeStorage: env.safeStorage, isTrustedWebContents: () => false, platform })
  install('win32')()
  assert.throws(() => install('linux'), /macOS or Windows/)
})
