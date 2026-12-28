const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { installFileOpen, safeFileName } = require('./file-open-ipc.cjs')

function fixture (t, platform = 'darwin') {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'xim-file-open-'))
  const handlers = new Map()
  const ipcMain = { handle: (name, handler) => handlers.set(name, handler), removeHandler: name => handlers.delete(name) }
  const opened = []
  const revealed = []
  const frame = { url: 'app://xim/chats' }
  const sender = Object.assign(new EventEmitter(), { mainFrame: frame, isDestroyed: () => false })
  const files = installFileOpen({ app: { getPath: () => temp }, ipcMain, shell: { openPath: async file => { opened.push(file); return '' }, showItemInFolder: file => revealed.push(file) }, isTrustedWebContents: value => value === sender, platform })
  t.after(async () => {
    await files.dispose()
    fs.rmSync(temp, { recursive: true, force: true })
  })
  const event = { sender, senderFrame: frame }
  const call = (name, request, from = event) => handlers.get(`xim:file:${name}`)(from, request)
  return { temp, call, opened, revealed, sender, event, files }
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

test('starts only documents and media; anything else is shown in its folder', async t => {
  for (const platform of ['darwin', 'win32']) {
    const f = fixture(t, platform)
    const names = ['Run.command', 'a.terminal', 'b.fileloc', 'c.inetloc', 'd.webloc', 'e.app', 'f.pkg', 'g.dmg', 'h.zip', 'i.sh', 'j.html', 'k.svg', 'README', 'x.py', 'y.url', 'z.lnk']
    for (const name of [...names, '报告.PDF', 'photo.jpeg', 'notes.docx']) {
      const token = await f.call('create', { name, size: 1 })
      await f.call('write', { token, bytes: Uint8Array.of(1) })
      assert.equal(await f.call('open', token), names.includes(name) ? 'revealed' : 'opened', name)
    }
    assert.deepEqual(f.revealed.map(file => path.basename(file)), names)
    assert.deepEqual(f.opened.map(file => path.basename(file)), ['报告.PDF', 'photo.jpeg', 'notes.docx'])
  }
})

test('on macOS a received file carries the quarantine mark', { skip: process.platform !== 'darwin' }, async t => {
  const f = fixture(t, 'darwin')
  const token = await f.call('create', { name: 'tool.command', size: 1 })
  await f.call('write', { token, bytes: Uint8Array.of(1) })
  await f.call('open', token)
  const mark = execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', f.revealed[0]], { encoding: 'utf8' }).trim()
  assert.match(mark, /^0081;[0-9a-f]{8};XIM;[0-9A-F-]{36}$/)
  assert.equal(fs.statSync(f.revealed[0]).mode & 0o777, 0o400)
})

test('on Windows a received program is shown in its folder, never started, and marked as downloaded', async t => {
  const f = fixture(t, 'win32')
  for (const name of ['setup.exe', 'invoice.pdf.EXE', 'run.bat', 'p.ps1', 'x.exe. . ', 'report.pdf']) {
    const token = await f.call('create', { name, size: 1 })
    await f.call('write', { token, bytes: Uint8Array.of(1) })
    await f.call('open', token)
  }
  assert.deepEqual(f.revealed.map(file => path.basename(file)), ['setup.exe', 'invoice.pdf.EXE', 'run.bat', 'p.ps1', 'x.exe'])
  assert.deepEqual(f.opened.map(file => path.basename(file)), ['report.pdf'])
  // On NTFS this is the file's Zone.Identifier stream; this test's disk shows it as a name.
  for (const file of [...f.revealed, ...f.opened])
    assert.equal(fs.readFileSync(file + ':Zone.Identifier', 'utf8'), '[ZoneTransfer]\r\nZoneId=3\r\n')
})

test('the Mac writes no Windows mark', async t => {
  const f = fixture(t)
  const token = await f.call('create', { name: 'notes.pdf', size: 1 })
  await f.call('write', { token, bytes: Uint8Array.of(1) })
  await f.call('open', token)
  assert.equal(fs.existsSync(f.opened[0] + ':Zone.Identifier'), false)
})

test('Windows file names avoid device names and trailing dots', () => {
  assert.equal(safeFileName('CON', 'win32'), '_CON')
  assert.equal(safeFileName('nul.txt', 'win32'), '_nul.txt')
  assert.equal(safeFileName('com1.log', 'win32'), '_com1.log')
  assert.equal(safeFileName('console.txt', 'win32'), 'console.txt')
  assert.equal(safeFileName('a.exe. .', 'win32'), 'a.exe')
  assert.equal(safeFileName('CON', 'darwin'), 'CON')
})
