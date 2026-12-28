const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const { EventEmitter } = require('node:events')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { confirmation, installKeyVault } = require('./vault-host.cjs')

/** A stand-in vault process: answers calls with `reply`, and lets the test speak for it. */
function fakeUtility (reply = (method, args) => ({ ok: true, value: [method, args] })) {
  const children = []
  return {
    children,
    fork (modulePath, args, options) {
      const child = new EventEmitter()
      Object.assign(child, { modulePath, options, sent: [], killed: false })
      child.postMessage = message => {
        child.sent.push(message)
        if (message.type === 'init')
          queueMicrotask(() => child.emit('message', { type: 'ready' }))
        if (message.type === 'call')
          queueMicrotask(() => child.emit('message', { type: 'reply', id: message.id, ...reply(message.method, message.args) }))
      }
      child.kill = () => {
        child.killed = true
      }
      children.push(child)
      return child
    },
  }
}

const vault = { module: 'web/xim-e2ee/v9/vault.js', wasm: 'web/xim-e2ee/v9/vendor/keys.wasm' }

/**
 * The answer the main process sent the vault process for request `id`, once it has: root keys touch
 * the disk (write, fsync, rename), so a fixed wait was sometimes too short on a busy machine.
 */
async function answerTo (child, id) {
  for (const started = Date.now(); Date.now() - started < 5000;) {
    const answer = child.sent.find(message => message.type === 'answer' && message.id === id)
    if (answer)
      return answer
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error(`no answer to ${id}`)
}

async function fixture (t, { reply, response = 1, keyringDown = false, chat, bundle = vault } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xim-vault-host-test-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const wrapping = crypto.randomBytes(32)
  const safeStorage = {
    isEncryptionAvailable: () => !keyringDown,
    encryptString (text) {
      const nonce = crypto.randomBytes(12)
      const cipher = crypto.createCipheriv('aes-256-gcm', wrapping, nonce)
      return Buffer.concat([nonce, Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]), cipher.getAuthTag()])
    },
    decryptString (envelope) {
      const decipher = crypto.createDecipheriv('aes-256-gcm', wrapping, envelope.subarray(0, 12))
      decipher.setAuthTag(envelope.subarray(envelope.length - 16))
      return Buffer.concat([decipher.update(envelope.subarray(12, envelope.length - 16)), decipher.final()]).toString('utf8')
    },
  }
  const handlers = new Map()
  const frame = { url: 'app://xim/chats' }
  const sender = { mainFrame: frame, isDestroyed: () => false }
  const shown = []
  const restarts = []
  const utility = fakeUtility(reply)
  const dispose = installKeyVault({
    app: { isReady: () => true, getPath: () => root, getLocale: () => 'zh-CN' },
    ipcMain: { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) },
    utilityProcess: utility,
    dialog: { showMessageBox: async (win, options) => {
      shown.push({ win, options })
      return { response }
    } },
    safeStorage, isTrustedWebContents: value => value === sender, parentWindow: () => 'window', directory: '/app', platform: 'darwin',
    chat, vault: bundle, relaunch: () => restarts.push('relaunch'),
  })
  t.after(dispose)
  const call = (method, args, senderFrame = frame) => handlers.get('xim:vault')({ sender, senderFrame }, { method, args })
  return { root, frame, sender, handlers, utility, shown, restarts, call, dispose }
}

test('the page reaches the vault only from the main frame of an XIM window, by a known method', async t => {
  const env = await fixture(t)
  await assert.rejects(env.call('seal', [], { ...env.frame }), /Untrusted/)
  env.frame.url = 'https://xim.example.test'
  await assert.rejects(env.call('seal', []), /Untrusted/)
  env.frame.url = 'app://xim/'
  assert.deepEqual(await env.call('keys.dumpSecrets', []), { ok: false, error: 'Invalid' })
  assert.deepEqual(await env.call('seal', 'not a list'), { ok: false, error: 'Invalid' })
  assert.deepEqual(await env.call('seal', [1]), { ok: true, value: ['seal', [1]] })
  const [child] = env.utility.children
  assert.equal(child.modulePath, path.join('/app', 'e2ee/vault-process.mjs'))
  // No chat server recorded: the vault gets none and sends no copies.
  assert.deepEqual(child.sent[0], {
    type: 'init', module: path.join('/app', vault.module), wasm: path.join('/app', vault.wasm), data: path.join(env.root, 'xim-e2ee-vault'), chat: undefined,
  })
})

test('the vault hears of the chat server the shell read, and starts only from a recorded bundle', async t => {
  const env = await fixture(t, { chat: 'https://chat.example.test/api' })
  await env.call('seal', [])
  assert.equal(env.utility.children[0].sent[0].chat, 'https://chat.example.test/api')
  const bare = await fixture(t, { bundle: null })
  assert.deepEqual(await bare.call('seal', []), { ok: false, error: 'Invalid' })
  assert.equal(bare.utility.children.length, 0)
})

test('a reply that arrives after the page navigated away is not handed to the new page', async t => {
  let release
  const env = await fixture(t)
  const [child] = await Promise.all([env.call('seal', []).then(() => env.utility.children[0])])
  child.postMessage = message => {
    if (message.type === 'call')
      release = () => child.emit('message', { type: 'reply', id: message.id, ok: true, value: 'secret' })
  }
  const pending = env.call('open', [])
  await new Promise(resolve => setImmediate(resolve))
  env.frame.url = 'https://untrusted.example.test'
  release()
  await assert.rejects(pending, /Untrusted/)
})

test('root keys go to the vault process, Keychain-sealed on the disk', async t => {
  const env = await fixture(t)
  await env.call('seal', [])
  const [child] = env.utility.children
  const scope = 'a'.repeat(64)
  child.emit('message', { type: 'rootKey', id: 7, scope, existingState: false })
  const answer = await answerTo(child, 7)
  assert.equal(answer.ok, true)
  assert.equal(answer.value.byteLength, 32)
  const envelope = await fs.readFile(path.join(env.root, 'xim-e2ee-keyring', scope + '.key'))
  assert.equal(envelope.includes(Buffer.from(answer.value).toString('base64')), false)
  child.emit('message', { type: 'rootKey', id: 8, scope: '../x', existingState: false })
  assert.deepEqual(await answerTo(child, 8), { type: 'answer', id: 8, ok: false, error: 'Invalid' })
})

test('confirmations are system dialogs in the main process\'s own words, one at a time', async t => {
  const env = await fixture(t, { response: 0 })
  await env.call('seal', [])
  const [child] = env.utility.children
  child.emit('message', { type: 'confirm', id: 1, request: { kind: 'pairing', device: 'xd_new' } })
  child.emit('message', { type: 'confirm', id: 2, request: { kind: 'made-up', device: 'x' } })
  await answerTo(child, 1)
  assert.equal(env.shown.length, 1)
  assert.equal(env.shown[0].win, 'window')
  assert.match(env.shown[0].options.message, /加密账户交给另一台设备/)
  assert.match(env.shown[0].options.detail, /xd_new/)
  assert.equal(env.shown[0].options.cancelId, 0)
  assert.deepEqual(child.sent.filter(message => message.type === 'answer').map(message => [message.id, message.value]), [[2, false], [1, false]])
})

test('a stopped vault fails its pending calls and starts again on the next one', async t => {
  const env = await fixture(t, { reply: () => ({}) })
  const first = env.utility.fork
  env.utility.fork = (...args) => {
    const child = first(...args)
    const post = child.postMessage
    child.postMessage = message => {
      if (message.type === 'call')
        return queueMicrotask(() => child.emit('exit', 1))
      post(message)
    }
    return child
  }
  assert.deepEqual(await env.call('seal', []), { ok: false, error: 'Invalid' })
  assert.deepEqual(await env.call('seal', []), { ok: false, error: 'Invalid' })
  assert.equal(env.utility.children.length, 2)
})

test('the vault runs on macOS and Windows only, and stops with the app', async t => {
  const env = await fixture(t)
  await env.call('seal', [])
  env.dispose()
  assert.equal(env.utility.children[0].killed, true)
  assert.equal(env.handlers.size, 0)
  assert.throws(() => installKeyVault({ app: { isReady: () => true }, platform: 'linux' }), /macOS or Windows/)
  assert.equal(confirmation({ kind: 'signIn' }, false).buttons[1], 'Allow')
  assert.equal(confirmation({ kind: 'nothing' }, true), undefined)
})

test('a system keyring that refuses tells the vault so, apart from other failures', async t => {
  const env = await fixture(t, { keyringDown: true })
  await env.call('seal', [])
  const [child] = env.utility.children
  child.emit('message', { type: 'rootKey', id: 9, scope: 'b'.repeat(64), existingState: true })
  assert.deepEqual(await answerTo(child, 9), { type: 'answer', id: 9, ok: false, error: 'Keyring' })
  // Electron keeps that failure until the app restarts: now, and only now, the page may restart it.
  assert.deepEqual(await env.call('relaunch', []), { ok: true })
  assert.deepEqual(env.restarts, ['relaunch'])
})

test('the page cannot restart the app while the keyring works', async t => {
  const env = await fixture(t)
  assert.deepEqual(await env.call('relaunch', []), { ok: false, error: 'Invalid' })
  assert.deepEqual(env.restarts, [])
})
