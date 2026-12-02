import assert from 'node:assert/strict'
import test from 'node:test'
import { createMediaReadQueue } from './media-read-queue.ts'
const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }

test('replacement waits for cancelled transport to settle and late plaintext is wiped', async () => {
  const entered = deferred()
  const finish = deferred()
  let calls = 0
  let oldSignal
  const reads = createMediaReadQueue(async (_start, length, signal) => {
    calls++
    if (calls === 1) { oldSignal = signal; entered.resolve(); return finish.promise }
    return new Uint8Array(length).fill(8)
  }, () => true)
  const first = reads.read(1, 0, 4)
  const rejected = assert.rejects(first)
  await entered.promise
  reads.cancel(1)
  assert.equal(oldSignal.aborted, true)
  const next = reads.read(2, 4, 4)
  await Promise.resolve()
  assert.equal(calls, 1)
  const late = new Uint8Array(4).fill(7)
  finish.resolve(late)
  await rejected
  assert.deepEqual(await next, new Uint8Array(4).fill(8))
  assert.ok(late.every(byte => byte === 0))
  reads.close()
  await assert.rejects(reads.read(3, 0, 4))
})
test('closing cancels both active reads; cancellation cannot stop an unrelated range', async () => {
  const entered = deferred()
  const signals = []
  const reads = createMediaReadQueue(async (_start, _length, signal) => {
    signals.push(signal)
    if (signals.length === 2) entered.resolve()
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
  }, () => true)
  const first = assert.rejects(reads.read(1, 0, 4))
  const second = assert.rejects(reads.read(2, 4, 4))
  await entered.promise
  reads.cancel(99)
  assert.ok(signals.every(signal => !signal.aborted))
  reads.close()
  await Promise.all([first, second])
  assert.ok(signals.every(signal => signal.aborted))
})
