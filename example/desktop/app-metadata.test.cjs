const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const { chatURL, readAppMetadata } = require('./app-metadata.cjs')

const quiet = { warn: () => {} }

async function directory (t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'xim-app-metadata-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  return root
}

test('the chat server is an http(s) URL, without its trailing slash', () => {
  assert.equal(chatURL('https://chat.example.test/api/'), 'https://chat.example.test/api')
  for (const value of ['javascript:alert(1)', 'file:///etc/passwd', 'wss://chat.example.test', 'not a url'])
    assert.throws(() => chatURL(value))
})

test('reads the servers, the chat server and the vault bundle stage.cjs recorded', async t => {
  const root = await directory(t)
  const vault = { module: 'web/xim-e2ee/v9/vault.js', wasm: 'web/xim-e2ee/v9/modules/xim-e2ee/web/vendor/xim_e2ee_bg.wasm' }
  await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ ximConnect: ['https://im.example.test'], ximChat: 'https://chat.example.test/api/', ximVault: vault }))
  assert.deepEqual(await readAppMetadata(root, quiet), { connect: ['https://im.example.test'], chat: 'https://chat.example.test/api', vault })
})

test('the vault sends group-key copies only to a recorded http(s) chat server, and loads only files under web/', async t => {
  const root = await directory(t)
  for (const ximChat of ['javascript:alert(1)', 'file:///etc/passwd', 42, undefined]) {
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ ximConnect: [], ximChat }))
    assert.equal((await readAppMetadata(root, quiet)).chat, undefined)
  }
  for (const module of ['/etc/vault.js', 'web/../vault.js', 'vault.js', 'web/./vault.js', 'web/', 'web\\vault.js', 7]) {
    await fs.writeFile(path.join(root, 'package.json'), JSON.stringify({ ximConnect: [], ximVault: { module, wasm: 'web/keys.wasm' } }))
    assert.equal((await readAppMetadata(root, quiet)).vault, undefined, String(module))
  }
  await fs.writeFile(path.join(root, 'package.json'), '{')
  assert.deepEqual(await readAppMetadata(root, quiet), { connect: [] })
})
