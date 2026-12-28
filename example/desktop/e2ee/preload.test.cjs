const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const test = require('node:test')
const vm = require('node:vm')

function fixture () {
  const exposed = new Map()
  const listeners = new Map()
  const documentEvents = new Map()
  const sent = []
  let next = 0
  const ipcRenderer = {
    on: (name, handler) => listeners.set(name, handler),
    send: (name, data) => sent.push({ name, data: structuredClone(data) }),
    async invoke (name, request) {
      if (name === 'xim:vault') {
        sent.push({ name, data: request })
        return request.method === 'seal' ? { ok: true, value: 'sealed' } : { ok: false, error: request.method === 'open' ? 'Declined' : 42 }
      }
      assert.equal(name, 'xim:e2ee:media-open')
      const token = (++next).toString(16).padStart(64, '0')
      return { token, uri: 'app://xim/__xim_e2ee_media/' + token }
    },
  }
  const context = vm.createContext({
    require (name) {
      assert.equal(name, 'electron')
      return { ipcRenderer, contextBridge: { exposeInMainWorld: (name, value) => exposed.set(name, value) } }
    },
    window: { addEventListener: (name, handler) => documentEvents.set(name, handler) },
    Uint8Array,
  })
  vm.runInContext(readFileSync(join(__dirname, 'preload.cjs'), 'utf8'), context)
  return { bridge: exposed.get('ximEncryptedMedia'), exposed, sent,
    dispatch: (name, value) => listeners.get('xim:e2ee:media-' + name)({}, value),
    pagehide: () => documentEvents.get('pagehide')(),
  }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('preload forwards bounded read IDs, cancels only the selected read and wipes its late reply', async () => {
  const f = fixture()
  let entered
  const started = new Promise(resolve => { entered = resolve })
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  const cancelled = []
  const bytes = new Uint8Array(4).fill(7)
  const lease = await f.bridge.open({ size: 100, mime: 'video/mp4' }, async (id, start, length) => {
    assert.deepEqual([id, start, length], [3, 2, 4])
    entered()
    await gate
    return bytes
  }, id => cancelled.push(id))
  assert.equal(f.bridge.version, 2)
  f.dispatch('read', { token: lease.token, id: 3, start: 2, length: 4 })
  await started
  f.dispatch('cancel', { token: 'f'.repeat(64), id: 3 })
  assert.deepEqual(cancelled, [])
  f.dispatch('cancel', { token: lease.token, id: 3 })
  finish()
  await tick()
  assert.deepEqual(cancelled, [3])
  assert.ok(bytes.every(value => value === 0))
  assert.equal(f.sent.length, 0)
  f.bridge.release(lease.token)
  assert.equal(f.sent[0].name, 'xim:e2ee:media-release')
})
test('main-process revocation cancels every read without echoing another release', async () => {
  const f = fixture()
  const cancelled = []
  const bytes = new Uint8Array([9])
  let finish
  const gate = new Promise(resolve => { finish = resolve })
  const lease = await f.bridge.open({ size: 100, mime: 'video/mp4' }, async () => { await gate; return bytes }, id => cancelled.push(id))
  f.dispatch('read', { token: lease.token, id: 1, start: 0, length: 1 })
  await tick()
  f.dispatch('revoked', { token: lease.token })
  finish()
  await tick()
  assert.deepEqual(cancelled, [1])
  assert.equal(f.sent.length, 0)
  assert.equal(bytes[0], 0)
})
test('navigation during capability creation releases the late main-process lease', async () => {
  const f = fixture()
  const pending = f.bridge.open({ size: 100, mime: 'video/mp4' }, async () => new Uint8Array(1), () => {})
  f.pagehide()
  await assert.rejects(pending, /document changed/)
  assert.equal(f.sent.length, 1)
  assert.equal(f.sent[0].name, 'xim:e2ee:media-release')
})
test('successful IPC sends snapshot bytes before clearing the preload copy', async () => {
  const f = fixture()
  const bytes = new Uint8Array([4, 5])
  const lease = await f.bridge.open({ size: 100, mime: 'video/mp4' }, async () => bytes, () => {})
  f.dispatch('read', { token: lease.token, id: 1, start: 0, length: 2 })
  await tick()
  assert.equal(f.sent[0].name, 'xim:e2ee:media-reply')
  assert.deepEqual(f.sent[0].data.bytes, new Uint8Array([4, 5]))
  assert.deepEqual(bytes, new Uint8Array(2))
  f.bridge.release(lease.token)
})

test('the key vault bridge sends one named request and passes back its value or failure tag, never a raw key API', async () => {
  const f = fixture()
  assert.equal(f.exposed.has('ximEncryptionKeyring'), false)
  const vault = f.exposed.get('ximKeyVault')
  assert.equal(vault.version, 1)
  assert.equal(await vault.call('seal', [1]), 'sealed')
  assert.equal(JSON.stringify(f.sent.at(-1)), JSON.stringify({ name: 'xim:vault', data: { method: 'seal', args: [1] } }))
  await assert.rejects(vault.call('open', []), /^Error: Declined$/)
  await assert.rejects(vault.call('removeScope', []), /^Error: Invalid$/)
  for (const [method, args] of [['../x', []], ['keys.a.b', []], [3, []], ['seal', 'x']])
    await assert.rejects(vault.call(method, args), /Invalid/)
  assert.equal(f.sent.filter(entry => entry.name === 'xim:vault').length, 3)
})
