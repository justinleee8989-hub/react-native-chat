import assert from 'node:assert/strict'
import test from 'node:test'
import { onChatTokenRefused } from '../../auth/chat-token.ts'
import { E2EERequestError, requestE2EE } from './api-transport.ts'

const auth = { baseURL: 'https://chat.example.test', session: { userID: 'alice', chatToken: 'test-only', imToken: 'unused' }, current: () => true }

test('preserves numeric business errors without exposing server error details', async t => {
  for (const code of [20004, 20208, 500, 0xffffffff]) {
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ errCode: code, errMsg: 'private-response-detail', errDlt: 'private-response-detail' }) }))
    await assert.rejects(requestE2EE(auth, 'device/find', { userIDs: ['alice'] }), error => {
      assert.ok(error instanceof E2EERequestError)
      assert.equal(error.code, code)
      assert.equal(error.message, 'Encryption request failed')
      assert.ok(!JSON.stringify(error).includes('private-response-detail'))
      return true
    })
  }
})

test('malformed error codes cannot be promoted to revocation or other account state transitions', async t => {
  for (const code of ['20208', '20004', '0', null, undefined, true, [], [20208], {}, -1, 1.5, 0x100000000, Infinity]) {
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ errCode: code }) }))
    await assert.rejects(requestE2EE(auth, 'key_share/pull', { deviceID: 'phone' }), error => error instanceof E2EERequestError && error.code === 0)
  }
})

test('only an HTTP success with numeric zero releases the response data', async t => {
  const data = { users: [] }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ errCode: 0, data }) }))
  assert.equal(await requestE2EE(auth, 'device/find', { userIDs: ['alice'] }), data)
  t.mock.method(globalThis, 'fetch', async () => ({ ok: false, json: async () => ({ errCode: 0, data }) }))
  await assert.rejects(requestE2EE(auth, 'device/find', { userIDs: ['alice'] }), error => error instanceof E2EERequestError && error.code === 0)
})

test('a reply from a previous login cannot revoke the current account', async t => {
  let current = true
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => {
    current = false
    return { errCode: 20208 }
  } }))
  await assert.rejects(requestE2EE({ ...auth, current: () => current }, 'key_share/pull', { deviceID: 'phone' }), error => {
    assert.ok(!(error instanceof E2EERequestError))
    assert.equal(error.message, 'The signed-in account changed')
    return true
  })
})

test('a refused chat token is reported with the token, other errors are not', async t => {
  const refused = []
  const stop = onChatTokenRefused(token => refused.push(token))
  t.after(stop)
  for (const code of [20004, 1501, 1507, '1501']) {
    t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ errCode: code }) }))
    await assert.rejects(requestE2EE(auth, 'device/find', { userIDs: ['alice'] }), E2EERequestError)
  }
  // A string code is not a server code (malformed, as above): only the numeric ones count.
  assert.deepEqual(refused, ['test-only', 'test-only'])
})

test('a transport given its own fetch (the desktop vault: net.fetch) uses it, not the global one', async t => {
  const global = t.mock.method(globalThis, 'fetch', async () => { throw new Error('global fetch used') })
  const urls = []
  const own = async url => { urls.push(url); return { ok: true, json: async () => ({ errCode: 0, data: { ok: 1 } }) } }
  assert.deepEqual(await requestE2EE({ ...auth, fetch: own }, 'group_key/add', {}), { ok: 1 })
  assert.deepEqual(urls, ['https://chat.example.test/e2ee/group_key/add'])
  assert.equal(global.mock.callCount(), 0)
})
