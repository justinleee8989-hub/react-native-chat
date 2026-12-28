const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { accountFiles, failureOf, serveVault } = require('./vault-service.cjs')

const account = 'a'.repeat(64) + '.account'

async function directory (t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xim-vault-files-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return path.join(root, 'vault')
}

/** A stand-in for process.parentPort: what the vault posts, and a way to speak for the main process. */
function fakeParent () {
  const parent = new EventEmitter()
  parent.sent = []
  parent.postMessage = message => parent.sent.push(message)
  parent.send = data => parent.emit('message', { data })
  return parent
}

const settle = () => new Promise(resolve => setImmediate(resolve))
const replyTo = (parent, id) => parent.sent.find(message => message.type === 'reply' && message.id === id)

test('account records are written whole, private, and read back', async t => {
  const dir = await directory(t)
  const files = accountFiles(dir)
  assert.equal(await files.read(account), undefined)
  await files.write(account, new Uint8Array([1, 2, 3]))
  await files.write(account, new Uint8Array([4, 5]))
  assert.deepEqual(await files.read(account), new Uint8Array([4, 5]))
  // No temporary file is left behind, and only this user can read the record.
  assert.deepEqual(await fs.readdir(dir), [account])
  if (process.platform !== 'win32') {
    assert.equal((await fs.stat(path.join(dir, account))).mode & 0o777, 0o600)
    assert.equal((await fs.stat(dir)).mode & 0o777, 0o700)
  }
  await files.remove(account)
  await files.remove(account)
  assert.equal(await files.read(account), undefined)
})

test('a record name is a hash and nothing else: no paths, no other files', async t => {
  const dir = await directory(t)
  const files = accountFiles(dir)
  for (const name of ['../' + account, 'A'.repeat(64) + '.account', 'a'.repeat(63) + '.account', account + '.part', 'x.key', '', 42]) {
    await assert.rejects(files.read(name), /^Error: Invalid$/)
    await assert.rejects(files.write(name, new Uint8Array(1)), /^Error: Invalid$/)
    await assert.rejects(files.remove(name), /^Error: Invalid$/)
  }
  // A refused name writes nothing, not even a temporary file.
  await assert.rejects(fs.readdir(dir), { code: 'ENOENT' })
})

test('a write that cannot be put in place leaves no temporary file', async t => {
  const dir = await directory(t)
  // A directory where the record goes: the rename fails.
  await fs.mkdir(path.join(dir, account), { recursive: true })
  await fs.writeFile(path.join(dir, account, 'keep'), '')
  await assert.rejects(accountFiles(dir).write(account, new Uint8Array([1])))
  assert.deepEqual(await fs.readdir(dir), [account])
})

test('only the key functions\' own failures reach the page', () => {
  for (const message of ['Invalid', 'Decrypt', 'Signature', 'Declined', 'Keyring', 'Request', 'Request:404', 'Expired'])
    assert.equal(failureOf(new Error(message)), message)
  for (const value of [new Error('ENOENT: /Users/someone/Library/xim-e2ee-vault'), new Error('Request:12345678901'), new Error('Invalid '), 'Invalid', undefined, { message: 'Decrypt' }])
    assert.equal(failureOf(value), 'Invalid')
})

test('the vault starts on init, answers calls, and asks the main process for what it needs', async () => {
  const parent = fakeParent()
  const inits = []
  serveVault(parent, (init, ask) => {
    inits.push(init)
    return { call: async (method, args) => method === 'needs.key' ? ask('rootKey', { scope: args[0] }) : [method, args] }
  })
  parent.send({ type: 'call', id: 1, method: 'seal', args: [] })
  await settle()
  assert.deepEqual(parent.sent, [], 'no call is served before init')
  parent.send({ type: 'init', chat: 'https://chat.test' })
  parent.send({ type: 'init', chat: 'https://other.test' })
  await settle()
  assert.deepEqual(inits, [{ type: 'init', chat: 'https://chat.test' }])
  assert.deepEqual(parent.sent, [{ type: 'ready' }])
  parent.send({ type: 'call', id: 2, method: 'seal', args: [1] })
  parent.send({ type: 'call', id: 3, method: 'needs.key', args: ['s'] })
  await settle()
  assert.deepEqual(replyTo(parent, 2), { type: 'reply', id: 2, ok: true, value: ['seal', [1]] })
  const question = parent.sent.find(message => message.type === 'rootKey')
  assert.deepEqual(question, { type: 'rootKey', id: 1, scope: 's' })
  assert.equal(replyTo(parent, 3), undefined)
  parent.send({ type: 'answer', id: question.id, ok: true, value: 'key' })
  await settle()
  assert.deepEqual(replyTo(parent, 3), { type: 'reply', id: 3, ok: true, value: 'key' })
})

test('failed answers and calls come back as failure tags only', async () => {
  const parent = fakeParent()
  serveVault(parent, (_init, ask) => ({
    call: async method => {
      if (method === 'ask')
        return ask('confirm', { request: { kind: 'signIn' } })
      throw new Error(`could not open /secret/path/${method}`)
    },
  }))
  parent.send({ type: 'init' })
  await settle()
  parent.send({ type: 'call', id: 1, method: 'seal', args: [] })
  parent.send({ type: 'call', id: 2, method: 'ask', args: [] })
  await settle()
  assert.deepEqual(replyTo(parent, 1), { type: 'reply', id: 1, ok: false, error: 'Invalid' })
  const question = parent.sent.find(message => message.type === 'confirm')
  // An answer nobody waits for is dropped.
  parent.send({ type: 'answer', id: 99, ok: true })
  parent.send({ type: 'answer', id: question.id, ok: false, error: 'Declined' })
  await settle()
  assert.deepEqual(replyTo(parent, 2), { type: 'reply', id: 2, ok: false, error: 'Declined' })
})

test('a vault that cannot start says so', async () => {
  const parent = fakeParent()
  serveVault(parent, async () => { throw new Error('no wasm at /some/path') })
  parent.send({ type: 'init' })
  await settle()
  assert.deepEqual(parent.sent, [{ type: 'failed' }])
})
