import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import ts from 'typescript'

// The web/desktop home snapshot storage, on Node's WebCrypto: the browser's keyring and the page's
// storage area are stand-ins, the sealing is the real code.
function load (key) {
  const area = new Map()
  const compile = url => ts.transpileModule(readFileSync(url, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const binary = {}
  runInNewContext(compile(new URL('../../e2ee/binary.ts', import.meta.url)), { exports: binary, Uint8Array, atob, btoa, Error, Math, String })
  const exports = {}
  runInNewContext(compile(new URL('./sealed-storage.web.ts', import.meta.url)), {
    exports, crypto, TextEncoder, TextDecoder, Uint8Array, JSON,
    require: name => {
      if (name.endsWith('/e2ee/binary')) return binary
      if (name.endsWith('/browser-keyring')) return { deviceSealer: () => ({
        async seal (aad, plain) {
          const iv = crypto.getRandomValues(new Uint8Array(12))
          return { iv, data: new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, plain)) }
        },
        async open (aad, iv, data) {
          return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, data))
        },
      }) }
      if (name === './storage') return { storage: { getItem: async k => area.get(k) ?? null, setItem: async (k, v) => { area.set(k, v) }, removeItem: async k => { area.delete(k) } } }
      throw new Error(`Unexpected dependency ${name}`)
    },
  })
  return { storage: exports.homeStorage, area }
}
const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])

test('values are stored sealed and read back as written', async () => {
  const { storage, area } = load(await newKey())
  const value = JSON.stringify({ conversations: [{ showName: 'QA 群', latestMsg: '解密后的预览' }] })
  await storage.setItem('openim-home-v1:a', value)
  assert.equal(await storage.getItem('openim-home-v1:a'), value)
  const stored = area.get('xim-home:openim-home-v1:a')
  const sealed = Buffer.from(JSON.parse(stored).data, 'base64')
  for (const plain of ['QA 群', 'latestMsg', '解密后的预览'])
    assert.equal(sealed.includes(Buffer.from(plain)), false)
  await storage.removeItem('openim-home-v1:a')
  assert.equal(await storage.getItem('openim-home-v1:a'), null)
})

test('a value moved to another key, one under another key, or a plain one left by an older build does not open', async () => {
  const key = await newKey()
  const { storage, area } = load(key)
  await storage.setItem('openim-home-v1:a', 'mine')
  area.set('xim-home:openim-home-v1:b', area.get('xim-home:openim-home-v1:a'))
  await assert.rejects(storage.getItem('openim-home-v1:b'))
  const other = load(await newKey())
  other.area.set('xim-home:openim-home-v1:a', area.get('xim-home:openim-home-v1:a'))
  await assert.rejects(other.storage.getItem('openim-home-v1:a'))
  area.set('xim-home:openim-home-v1:c', JSON.stringify({ userID: 'me', version: 1, conversations: [] }))
  await assert.rejects(storage.getItem('openim-home-v1:c'))
})
