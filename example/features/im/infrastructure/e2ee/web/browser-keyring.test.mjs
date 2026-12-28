import assert from 'node:assert/strict'
import test from 'node:test'

// The desktop app is told by its user agent, read when the module loads.
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent: 'Mozilla/5.0 XIM-Desktop/1.2.3' } })
const { browserDeviceKey, deviceSealer, removeBrowserDeviceKey } = await import('./browser-keyring.ts')

const scope = 'ab'.repeat(32)

function bridge (reply = async () => undefined) {
  const calls = []
  globalThis.ximKeyVault = {
    version: 1,
    async call (method, args) {
      calls.push([method, args])
      return reply(method, args)
    },
  }
  return calls
}

test('in the desktop app records are sealed and opened by the key vault, the page never holding the root key', async () => {
  const sealed = { iv: new Uint8Array(12), data: new Uint8Array([9]) }
  const calls = bridge(async method => method === 'seal' ? sealed : new Uint8Array([1, 2, 3]))
  const sealer = deviceSealer(scope, true)
  assert.equal(await sealer.seal('me:group:g1', new Uint8Array([1, 2, 3])), sealed)
  assert.deepEqual([...await sealer.open('me:group:g1', sealed.iv, sealed.data)], [1, 2, 3])
  assert.deepEqual(calls.map(([method, args]) => [method, args.slice(0, 3)]), [['seal', [scope, true, 'me:group:g1']], ['open', [scope, true, 'me:group:g1']]])
  await assert.rejects(browserDeviceKey(scope, true), /stays in the key vault/)
})

test('removing the key asks the vault', async () => {
  const calls = bridge()
  await removeBrowserDeviceKey(scope)
  assert.deepEqual(calls, [['removeScope', [scope]]])
})

test('the user turning down the system dialog is a product error', async () => {
  bridge(async () => {
    throw new Error('Declined')
  })
  await assert.rejects(deviceSealer(scope, false).seal('x', new Uint8Array(1)), error => error.key === 'e2ee.vaultDeclined')
})

test('a system keyring that refused or did not answer is its own product error', async () => {
  bridge(async () => {
    throw new Error('Keyring')
  })
  await assert.rejects(deviceSealer(scope, true).open('x', new Uint8Array(12), new Uint8Array(1)), error => error.key === 'e2ee.keyringUnavailable')
})

test('without the vault the desktop app refuses instead of keeping the key in IndexedDB', async () => {
  delete globalThis.ximKeyVault
  assert.throws(() => deviceSealer('ef'.repeat(32), false), /key vault is unavailable/)
  await assert.rejects(removeBrowserDeviceKey('ef'.repeat(32)), /key vault is unavailable/)
})
