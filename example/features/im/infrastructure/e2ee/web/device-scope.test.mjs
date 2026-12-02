import assert from 'node:assert/strict'
import { createHash, webcrypto } from 'node:crypto'
import test from 'node:test'
import { encryptionAccountScope, encryptionDeviceScope } from './device-scope.ts'

function fixture (t) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto')
  Object.defineProperty(globalThis, 'crypto', { configurable: true, value: webcrypto })
  t.after(() => descriptor ? Object.defineProperty(globalThis, 'crypto', descriptor) : delete globalThis.crypto)
  return { userID: 'alice', deviceID: 'browser', baseURL: 'https://chat.test' }
}

test('matches native device scope and isolates service, account and reset identity', async t => {
  const account = fixture(t)
  const hash = createHash('sha256').update(JSON.stringify(['https://chat.test', 'alice:browser'])).digest('hex')
  assert.equal(await encryptionDeviceScope(account), hash)
  assert.equal(await encryptionDeviceScope({ ...account, baseURL: account.baseURL + '///' }), hash)
  for (const changed of [{ userID: 'bob' }, { deviceID: 'replacement' }, { baseURL: 'https://production.test' }])
    assert.notEqual(await encryptionDeviceScope({ ...account, ...changed }), hash)
})

test('rejects missing, malformed and ambiguous device scope before requesting any key', async t => {
  const account = fixture(t)
  for (const deviceID of [undefined, '', 'a:b', '#device', '\ud800', ' x', '🐱'.repeat(129)])
    await assert.rejects(encryptionDeviceScope({ ...account, deviceID }))
  assert.equal((await encryptionDeviceScope({ ...account, deviceID: '🐱'.repeat(128) })).length, 64)
  for (const baseURL of ['https://user:secret@chat.test', 'file:///tmp', 'https://chat.test#x', 'https://chat.test?token=secret'])
    await assert.rejects(encryptionDeviceScope({ ...account, baseURL }))
})


test('catalog scope matches the native account namespace without colliding with a device key', async t => {
  const account = fixture(t)
  const expected = createHash('sha256').update(JSON.stringify(['https://chat.test', 'alice'])).digest('hex')
  assert.equal(await encryptionAccountScope(account), expected)
  assert.notEqual(await encryptionDeviceScope(account), expected)
  assert.equal(await encryptionAccountScope({ ...account, baseURL: account.baseURL + '/' }), expected)
  assert.notEqual(await encryptionAccountScope({ ...account, userID: 'bob' }), expected)
})
