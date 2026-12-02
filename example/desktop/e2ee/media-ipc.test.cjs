const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const test = require('node:test')
const { installEncryptedMedia } = require('./media-ipc.cjs')

function fixture (t) {
  const handlers = new Map()
  const ipcMain = Object.assign(new EventEmitter(), { handle: (name, handler) => handlers.set(name, handler), removeHandler: name => handlers.delete(name) })
  const sent = []
  const frame = { url: 'app://xim/chats' }
  const sender = Object.assign(new EventEmitter(), { mainFrame: frame, isDestroyed: () => false,
    send (channel, data) {
      sent.push({ ...data, channel })
      if (channel !== 'xim:e2ee:media-read') return
      setImmediate(() => ipcMain.emit('xim:e2ee:media-reply', { sender, senderFrame: frame }, { token: data.token, id: data.id, bytes: new Uint8Array(data.length).fill(7) }))
    },
  })
  const router = installEncryptedMedia({ ipcMain, isTrustedWebContents: value => value === sender })
  const event = { sender, senderFrame: frame }
  const open = () => handlers.get('xim:e2ee:media-open')(event, { mime: 'video/mp4', size: 150000 })
  const request = (url, headers = {}, method = 'GET') => ({ url, method, headers: new Headers(headers), signal: new AbortController().signal })
  t.after(router.dispose)
  return { router, open, event, sender, ipcMain, handlers, request, sent }
}
test('only the trusted main frame registers short-lived media; metadata never contains a file or remote URL', async t => {
  const f = fixture(t)
  const open = f.handlers.get('xim:e2ee:media-open')
  await assert.rejects(open({ ...f.event, senderFrame: { url: 'app://xim/' } }, { size: 10, mime: 'video/mp4' }))
  await assert.rejects(open(f.event, { size: 10, mime: 'video/mp4', url: 'file:///private/data' }))
  await assert.rejects(open(f.event, { size: 10, mime: 'text/html' }))
  const lease = await f.open()
  assert.match(lease.uri, /^app:\/\/xim\/__xim_e2ee_media\/[a-f0-9]{64}$/)
})
test('serves requested authenticated ranges with no-store and never decrypts on HEAD', async t => {
  const f = fixture(t)
  const lease = await f.open()
  const head = f.router.handle(f.request(lease.uri, {}, 'HEAD'))
  assert.equal(head.headers.get('Content-Length'), '150000')
  assert.equal(f.sent.length, 0)
  const response = f.router.handle(f.request(lease.uri, { Range: 'bytes=65530-65550' }))
  assert.equal(response.status, 206)
  assert.equal(response.headers.get('Cache-Control'), 'no-store, private')
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), new Uint8Array(21).fill(7))
  assert.deepEqual(f.sent.map(item => [item.start, item.length]), [[65530, 21]])
  assert.equal(f.router.handle(f.request(lease.uri, { Range: 'bytes=150000-' })).status, 416)
})
test('capabilities cannot be guessed or released by another document and are revoked on navigation', async t => {
  const f = fixture(t)
  const lease = await f.open()
  f.ipcMain.emit('xim:e2ee:media-release', { ...f.event, senderFrame: {} }, lease.token)
  assert.equal(f.router.handle(f.request(lease.uri, {}, 'HEAD')).status, 200)
  assert.equal(f.router.handle(f.request('app://xim/__xim_e2ee_media/' + '0'.repeat(64))).status, 404)
  f.sender.emit('did-start-navigation', {}, 'app://xim/', false, true)
  assert.equal(f.router.handle(f.request(lease.uri)).status, 404)
})
test('explicit account release cancels streaming and the router leaves non-media assets alone', async t => {
  const f = fixture(t)
  const lease = await f.open()
  const response = f.router.handle(f.request(lease.uri))
  f.ipcMain.emit('xim:e2ee:media-release', f.event, lease.token)
  await assert.rejects(response.arrayBuffer())
  assert.equal(f.router.handle(f.request('app://xim/app.js')), undefined)
})

test('a cancelled HTTP range tells the owning renderer to abort exactly that read', async t => {
  const f = fixture(t)
  let entered
  const started = new Promise(resolve => { entered = resolve })
  f.sender.send = (channel, data) => {
    f.sent.push({ ...data, channel })
    if (channel === 'xim:e2ee:media-read') entered(data)
  }
  const lease = await f.open()
  const controller = new AbortController()
  const response = f.router.handle({ ...f.request(lease.uri), signal: controller.signal })
  const rejected = assert.rejects(response.arrayBuffer())
  const original = await started
  controller.abort()
  await rejected
  assert.ok(f.sent.some(item => item.channel === 'xim:e2ee:media-cancel' && item.token === lease.token && item.id === original.id))
  const late = new Uint8Array(original.length).fill(7)
  f.ipcMain.emit('xim:e2ee:media-reply', f.event, { token: lease.token, id: original.id, bytes: late })
  assert.ok(late.every(byte => byte === 0))
  assert.equal(f.router.handle(f.request(lease.uri, {}, 'HEAD')).status, 200)
})
