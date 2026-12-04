import assert from 'node:assert/strict'
import test from 'node:test'
import { pollPairingInbox } from './pairing-api.ts'

const auth = { baseURL: 'https://chat.example.test/', session: { userID: 'alice', chatToken: 'test-only', imToken: '' }, current: () => true }
const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }

test('a device waiting for approval collects what was kept for it until it stops', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const requests = []
  const replies = [
    { errCode: 0, data: { notices: [{ key: 'xim.e2ee.pair.signal', data: '{"kind":"nonce"}' }] } },
    { errCode: 500 },
    { errCode: 0, data: { notices: [{ key: 'xim.e2ee.pair', data: '{"requestID":"r"}' }, { key: 'xim.e2ee.pair', data: '{}' }] } },
  ]
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, token: options.headers.token, body: JSON.parse(options.body) })
    return { ok: true, json: async () => replies.shift() ?? { errCode: 0, data: { notices: [] } } }
  })
  const seen = []
  const stop = pollPairingInbox(auth, 'xd_new', notice => seen.push(notice.key))
  await flush()
  assert.deepEqual(requests[0], { url: 'https://chat.example.test/e2ee/device/pair/inbox', token: 'test-only', body: { deviceID: 'xd_new' } })
  assert.deepEqual(seen, ['xim.e2ee.pair.signal'])
  // A failed poll only waits for the next one.
  t.mock.timers.tick(1500)
  await flush()
  t.mock.timers.tick(1500)
  await flush()
  assert.deepEqual(seen, ['xim.e2ee.pair.signal', 'xim.e2ee.pair', 'xim.e2ee.pair'])
  stop()
  t.mock.timers.tick(6000)
  await flush()
  assert.equal(requests.length, 3)
})
