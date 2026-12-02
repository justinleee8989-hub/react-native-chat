import assert from 'node:assert/strict'
import test from 'node:test'
import { createPairingLifecycle } from './pairing-lifecycle.ts'

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve() }
const code = () => ({ qr: 'fixture', request: Uint8Array.of(1).buffer, requestID: 'request', deviceID: 'browser', expiresAt: Date.now() + 300000 })

function fixture (t, overrides = {}) {
  let receive
  const trace = { codes: [], errors: [], completed: 0, cancelled: [], detached: 0, current: true }
  const receiver = createPairingLifecycle({
    current: () => trace.current,
    subscribe: listener => { receive = listener; return () => { trace.detached++ } },
    onCode: value => trace.codes.push(value), onError: value => trace.errors.push(value), onComplete: () => { trace.completed++ },
    parse: () => ({ envelope: Uint8Array.of(2).buffer, keyVersion: 1 }),
    invalidateOnFinishError: true,
    create: () => ({ begin: async () => code(), cancel: async request => { trace.cancelled.push(request) }, resume: async () => false, finish: async () => {}, ...overrides }),
  })
  t.after(() => receiver.dispose())
  return { trace, receiver, receive: () => receive({}) }
}

test('clears the displayed QR and subscription after a worker finish failure', async t => {
  const f = fixture(t, { finish: async () => { throw new Error('state reloaded') } })
  await flush()
  f.receive()
  await flush()
  assert.deepEqual(f.trace.codes, ['fixture', ''])
  assert.equal(f.trace.errors.length, 1)
  assert.equal(f.trace.detached, 1)
  assert.equal(f.trace.cancelled.length, 1)
  f.receive()
  await flush()
  assert.equal(f.trace.errors.length, 1)
})

test('failed initialization unsubscribes and a late QR cannot survive disposal', async t => {
  const failed = fixture(t, { resume: async () => { throw new Error('unavailable') } })
  await flush()
  assert.equal(failed.trace.detached, 1)
  let release
  const late = fixture(t, { begin: () => new Promise(resolve => { release = resolve }) })
  await flush()
  late.receiver.dispose()
  release(code())
  await flush()
  assert.deepEqual(late.trace.codes, [])
  assert.equal(late.trace.cancelled.length, 1)
})
