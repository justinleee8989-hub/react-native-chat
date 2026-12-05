const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { installFileOpen, safeFileName } = require('./file-open-ipc.cjs')

function fixture (t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-file-open-'))
  const handlers = new Map()
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), removeHandler: name => handlers.delete(name) }
  const opened = []
  const frame = { url: 'app://xim/chats' }
  const sender = Object.assign(new EventEmitter(), { mainFrame: frame, isDestroyed: () => false })
  const files = installFileOpen({ app: { getPath: () => temp }, ipcMain, shell: { openPath: async file => { opened.push(file); return '' } }, isTrustedWebContents: value => value === sender })
  t.after(async () => {
    await files.dispose()
    fs.rmSync(temp, { recursive: true, force: true })
  })
  const event = { sender, senderFrame: frame }
  const call = (name, request, from = event) => handlers.get(`xim:file:${name}`)(from, request)
  return { temp, call, opened, sender, event, files }
}

test('writes the decrypted parts under the shell temporary folder and opens them in the default app', async t => {
  const f = fixture(t)
  const token = await f.call('create', { name: '../报告.pdf', size: 4 })
  await f.call('write', { token, bytes: Uint8Array.of(1, 2) })
  await f.call('write', { token, bytes: Uint8Array.of(3, 4) })
  await f.call('open', token)
  assert.equal(f.opened.length, 1)
  assert.equal(path.basename(f.opened[0]), '报告.pdf')
  assert.ok(f.opened[0].startsWith(path.join(f.temp, 'xim-open') + path.sep))
  assert.deepEqual([...fs.readFileSync(f.opened[0])], [1, 2, 3, 4])
  await assert.rejects(f.call('write', { token, bytes: Uint8Array.of(5) }), /unavailable/)
})

test('refuses other documents, more bytes than announced, and an incomplete file', async t => {
  const f = fixture(t)
  await assert.rejects(f.call('create', { name: 'a.txt', size: 1 }, { ...f.event, senderFrame: { url: 'app://xim/' } }), /Untrusted/)
  await assert.rejects(f.call('create', { name: 'a.txt', size: 1, path: '/tmp/a' }), /Invalid/)
  const token = await f.call('create', { name: 'a.txt', size: 1 })
  await assert.rejects(f.call('write', { token, bytes: Uint8Array.of(1, 2) }), /Invalid/)
  await assert.rejects(f.call('open', token), /unavailable/)
  const short = await f.call('create', { name: 'b.txt', size: 2 })
  await f.call('write', { token: short, bytes: Uint8Array.of(1) })
  await assert.rejects(f.call('open', short), /incomplete/)
  assert.equal(f.opened.length, 0)
  assert.deepEqual(fs.readdirSync(path.join(f.temp, 'xim-open')), [])
})

test('a closed window discards what it was writing; disposal empties the folder', async t => {
  const f = fixture(t)
  await f.call('create', { name: 'c.txt', size: 3 })
  f.sender.emit('destroyed')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.deepEqual(fs.readdirSync(path.join(f.temp, 'xim-open')), [])
  await f.files.dispose()
  assert.equal(fs.existsSync(path.join(f.temp, 'xim-open')), false)
})

test('file names keep no folders or control characters', () => {
  assert.equal(safeFileName('a/b\\c.txt'), 'c.txt')
  assert.equal(safeFileName('..'), 'file')
  assert.equal(safeFileName('x\u0000y?.txt'), 'x_y_.txt')
})
