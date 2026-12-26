import assert from 'node:assert/strict'
import test from 'node:test'

// The desktop app is told by its user agent, read when the module loads.
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 XIM-Desktop/1.2.3' } })
const { browserDeviceKey, removeBrowserDeviceKey } = await import('./browser-keyring.ts')

const scope = 'ab'.repeat(32)

function bridge () {
  const calls = []
  const given = []
  const keyring = {
    version: 1,
    async readDeviceKey (request) {
      calls.push(['read', request])
      const raw = new Uint8Array(32).fill(7)
      given.push(raw)
      return raw
    },
    async removeDeviceKey (request) { calls.push(['remove', request]) },
  }
  globalThis.ximEncryptionKeyring = keyring
  return { calls, given }
}

test('in the desktop app the root key comes from the Keychain bridge, non-extractable, its bytes wiped', async () => {
  const { calls, given } = bridge()
  const key = await browserDeviceKey(scope, true)
  assert.deepEqual(calls, [['read', { scope, existingState: true }]])
  assert.equal(key.extractable, false)
  assert.equal(key.algorithm.name, 'AES-GCM')
  assert.deepEqual([...given[0]], new Array(32).fill(0))
  // It still encrypts with the bridge's key.
  const iv = new Uint8Array(12)
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new Uint8Array([1, 2, 3]))
  const same = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), 'AES-GCM', false, ['decrypt'])
  assert.deepEqual([...new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, same, sealed))], [1, 2, 3])
  // Read once per page, then from memory.
  assert.equal(await browserDeviceKey(scope, true), key)
  assert.equal(calls.length, 1)
})

test('removing the key asks the bridge and forgets the cached one', async () => {
  const { calls } = bridge()
  await removeBrowserDeviceKey(scope)
  assert.deepEqual(calls, [['remove', { scope }]])
  await browserDeviceKey(scope, false)
  assert.deepEqual(calls[1], ['read', { scope, existingState: false }])
})

test('a failed read is not cached', async () => {
  const other = 'cd'.repeat(32)
  let fail = true
  globalThis.ximEncryptionKeyring = {
    version: 1,
    async readDeviceKey () {
      if (fail)
        throw new Error('Keychain locked')
      return new Uint8Array(32).fill(1)
    },
    async removeDeviceKey () {},
  }
  await assert.rejects(browserDeviceKey(other, true), /Keychain locked/)
  fail = false
  assert.equal((await browserDeviceKey(other, true)).extractable, false)
})

test('without the bridge the desktop app refuses instead of keeping the key in IndexedDB', async () => {
  delete globalThis.ximEncryptionKeyring
  await assert.rejects(browserDeviceKey('ef'.repeat(32), false), /keyring is unavailable/)
  await assert.rejects(removeBrowserDeviceKey('ef'.repeat(32)), /keyring is unavailable/)
})
