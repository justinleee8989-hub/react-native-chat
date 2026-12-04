import assert from 'node:assert/strict'
import test from 'node:test'
import { pairOfferDetails, pollPairingInbox, sendPairSignal } from './pairing-api.ts'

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

test('an offer carries what the device says it is; other signals do not', async t => {
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    bodies.push(JSON.parse(options.body))
    return { ok: true, json: async () => ({ errCode: 0, data: {} }) }
  })
  const device = { model: 'iPhone 15', os: 'iOS 18.2' }
  const signal = kind => ({ deviceID: 'xd_new', toDeviceID: kind === 'offer' ? '' : 'xd_old', sessionID: 'ab'.repeat(32), kind, payload: new Uint8Array(32) })
  await sendPairSignal(auth, signal('offer'), device)
  await sendPairSignal(auth, signal('reveal'), device)
  assert.deepEqual(bodies[0].device, device)
  assert.equal('device' in bodies[1], false)
})

test('the trusted device reads who sent an offer, and nothing when the server kept nothing', async t => {
  const replies = [
    { errCode: 0, data: { offer: { deviceID: 'xd_new', model: 'iPhone 15', os: 'iOS 18.2', ip: '113.88.12.34', extra: 1 } } },
    { errCode: 0, data: { offer: null } },
    { errCode: 0, data: { offer: { deviceID: 'xd_other', model: 'Pixel' } } },
    { errCode: 500 },
  ]
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    return { ok: true, json: async () => replies.shift() }
  })
  assert.deepEqual(await pairOfferDetails(auth, 'ab'.repeat(32), 'xd_new'), { deviceID: 'xd_new', model: 'iPhone 15', os: 'iOS 18.2', ip: '113.88.12.34', location: '' })
  assert.equal(urls[0], 'https://chat.example.test/e2ee/device/pair/offer')
  assert.equal(await pairOfferDetails(auth, 'ab'.repeat(32), 'xd_new'), undefined)
  // Filed for another device: not this offer's sender.
  assert.equal(await pairOfferDetails(auth, 'ab'.repeat(32), 'xd_new'), undefined)
  assert.equal(await pairOfferDetails(auth, 'ab'.repeat(32), 'xd_new'), undefined)
})
