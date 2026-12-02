import assert from 'node:assert/strict'
import test from 'node:test'
import { createNativeMediaReadLease } from './native-media-lease.ts'
const lease = 'a'.repeat(32)
const request = { lease, request: '12345678-1234-1234-1234-123456789012', start: 0, length: 4 }
const media = { size: 4, key: 'secret', url: 'https://objects.test/sealed' }
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
test('native view receives only an authenticated requested range and owned bytes are wiped', async () => {
  const bytes = Uint8Array.of(1, 2, 3, 4)
  const replies = []
  const reader = createNativeMediaReadLease({ lease, media, current: () => true,
    read: async () => bytes.buffer, respond: async (...value) => { replies.push(value) }, failed: () => assert.fail('unexpected failure'),
  })
  await reader.receive(request)
  assert.deepEqual(replies, [[lease, request.request, 'AQIDBA==']])
  assert.ok(bytes.every(byte => byte === 0))
})
test('unmount aborts reads and wipes late data without replying to a replaced native view', async () => {
  const gate = deferred()
  const bytes = Uint8Array.of(1, 2, 3, 4)
  const entered = deferred()
  let signal
  let replies = 0
  const reader = createNativeMediaReadLease({ lease, media, current: () => true,
    read: async (_media, _start, _length, _current, value) => { signal = value; entered.resolve(); return gate.promise },
    respond: async () => { replies++ }, failed: () => assert.fail('unmount is not an authentication failure'),
  })
  const pending = reader.receive(request)
  await entered.promise
  reader.close()
  assert.equal(signal.aborted, true)
  gate.resolve(bytes.buffer)
  await pending
  assert.equal(replies, 0)
  assert.ok(bytes.every(byte => byte === 0))
})
test('oversized or out-of-file requests cannot reach the Rust/network adapter', async () => {
  let reads = 0
  let failures = 0
  const reader = createNativeMediaReadLease({ lease, media, current: () => true, read: async () => { reads++; return new ArrayBuffer(0) }, respond: async () => {}, failed: () => { failures++ } })
  await reader.receive({ ...request, length: 65537 })
  assert.equal(reads, 0)
  assert.equal(failures, 1)
  await reader.receive(request)
  assert.equal(reads, 0)
})

test('seek cancels only its old range; late plaintext is wiped without closing the new reader', async () => {
  const gate = deferred()
  const bytes = Uint8Array.of(1, 2, 3, 4)
  const replies = []
  const entered = deferred()
  let oldSignal
  let calls = 0
  const reader = createNativeMediaReadLease({ lease, media, current: () => true,
    read: async (_media, _start, _length, _current, signal) => {
      if (calls++ === 0) { oldSignal = signal; entered.resolve(); return gate.promise }
      return Uint8Array.of(5, 6, 7, 8).buffer
    },
    respond: async (...value) => { replies.push(value) }, failed: () => assert.fail('seek must not fail playback'),
  })
  const old = reader.receive(request)
  await entered.promise
  reader.cancel({ ...request, lease: 'b'.repeat(32) })
  assert.equal(oldSignal.aborted, false)
  reader.cancel(request)
  assert.equal(oldSignal.aborted, true)
  const next = { ...request, request: '22345678-1234-1234-1234-123456789012' }
  const replacement = reader.receive(next)
  await Promise.resolve()
  assert.equal(calls, 1, 'replacement must wait for cancelled transport to settle')
  gate.resolve(bytes.buffer)
  await Promise.all([old, replacement])
  assert.deepEqual(replies, [[lease, next.request, 'BQYHCA==']])
  assert.ok(bytes.every(byte => byte === 0))
})
test('aborted seek fetch rejects without poisoning later ranges', async () => {
  const entered = deferred()
  const reader = createNativeMediaReadLease({ lease, media, current: () => true,
    read: async (_media, _start, _length, _current, signal) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
      entered.resolve()
    }),
    respond: async () => assert.fail('cancelled read must not reply'), failed: () => assert.fail('cancel is not authentication failure'),
  })
  const pending = reader.receive(request)
  await entered.promise
  reader.cancel(request)
  await pending
  reader.close()
})

test('native response can request the next range before the bridge promise settles', async () => {
  const response = deferred()
  const handedOff = deferred()
  const otherRead = deferred()
  const firstBytes = Uint8Array.of(1, 2, 3, 4)
  const second = { ...request, request: '22345678-1234-1234-1234-123456789012' }
  const third = { ...request, request: '32345678-1234-1234-1234-123456789012' }
  const replies = []
  let calls = 0
  let replacement
  const reader = createNativeMediaReadLease({ lease, media, current: () => true,
    read: async () => {
      calls++
      if (calls === 1) return firstBytes.buffer
      if (calls === 2) return otherRead.promise
      return Uint8Array.of(9, 10, 11, 12).buffer
    },
    respond: async (_lease, id, bytes) => {
      replies.push([id, bytes])
      if (id === request.request) {
        assert.ok(firstBytes.every(byte => byte === 0), 'plaintext must be wiped before crossing the async response boundary')
        replacement = reader.receive(third)
        handedOff.resolve()
        await response.promise
      }
    },
    failed: () => assert.fail('a completed read must not occupy a native request slot'),
  })
  const first = reader.receive(request)
  const other = reader.receive(second)
  await handedOff.promise
  await replacement
  assert.equal(calls, 3)
  assert.deepEqual(replies, [[request.request, 'AQIDBA=='], [third.request, 'CQoLDA==']])
  response.resolve()
  otherRead.resolve(Uint8Array.of(5, 6, 7, 8).buffer)
  await Promise.all([first, other])
  assert.equal(replies.length, 3)
})

test('the handoff does not permit three unfinished authenticated reads', async () => {
  const gate = deferred()
  const signals = []
  const entered = deferred()
  let failures = 0
  const reader = createNativeMediaReadLease({ lease, media, current: () => true,
    read: async (_media, _start, _length, _current, signal) => { signals.push(signal); if (signals.length === 2) entered.resolve(); return gate.promise },
    respond: async () => assert.fail('closed reads must not respond'), failed: () => { failures++ },
  })
  const first = reader.receive(request)
  const second = reader.receive({ ...request, request: '22345678-1234-1234-1234-123456789012' })
  await entered.promise
  await reader.receive({ ...request, request: '32345678-1234-1234-1234-123456789012' })
  assert.equal(signals.length, 2)
  assert.equal(failures, 1)
  assert.ok(signals.every(signal => signal.aborted))
  const bytes = Uint8Array.of(1, 2, 3, 4)
  gate.resolve(bytes.buffer)
  await Promise.all([first, second])
  assert.ok(bytes.every(byte => byte === 0))
})
