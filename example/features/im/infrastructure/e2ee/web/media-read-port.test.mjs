import assert from 'node:assert/strict'
import test from 'node:test'
import { MessageChannel } from 'node:worker_threads'
import { attachMediaReadPort, serveMediaReadPort } from './media-read-port.ts'

const tick = () => new Promise(resolve => setImmediate(resolve))
function fixture (t, read, current = () => true) {
  const channel = new MessageChannel()
  const release = serveMediaReadPort(channel.port1, read, current)
  const reader = attachMediaReadPort(channel.port2)
  t.after(() => { release(); reader.close() })
  return { reader, release }
}
test('authenticated ranges transfer ownership without retaining plaintext copies', async t => {
  let sent
  const f = fixture(t, async (_start, length) => { sent = new Uint8Array(length).fill(7); return sent })
  const bytes = await f.reader.read(10, 8, new AbortController().signal)
  assert.deepEqual(new Uint8Array(bytes), new Uint8Array(8).fill(7))
  assert.equal(sent.byteLength, 0)
})
test('aborted consumers reject and late plaintext is wiped', async t => {
  let complete
  let entered
  const started = new Promise(resolve => { entered = resolve })
  const f = fixture(t, () => { entered(); return new Promise(resolve => { complete = resolve }) })
  const controller = new AbortController()
  const pending = f.reader.read(0, 8, controller.signal)
  const rejected = assert.rejects(pending)
  await started
  controller.abort()
  await rejected
  await tick()
  const late = new Uint8Array(8).fill(9)
  complete(late)
  await tick()
  assert.ok(late.every(value => value === 0))
})
test('account revocation closes a player and rejects outstanding requests', async t => {
  let live = true
  const f = fixture(t, async () => new Uint8Array(8), () => live)
  live = false
  await assert.rejects(f.reader.read(0, 8, new AbortController().signal))
  assert.equal(f.reader.current(), false)
})
test('failed authentication is not a successful empty range', async t => {
  const f = fixture(t, async () => { throw new Error('bad tag') })
  await assert.rejects(f.reader.read(0, 8, new AbortController().signal))
})

test('closing the consumer port aborts an outstanding producer download', async t => {
  let entered
  const started = new Promise(resolve => { entered = resolve })
  let aborted
  const cancelled = new Promise(resolve => { aborted = resolve })
  const f = fixture(t, async (_start, _length, signal) => {
    entered()
    return new Promise((_, reject) => signal.addEventListener('abort', () => { aborted(); reject(new Error('cancelled')) }, { once: true }))
  })
  const pending = assert.rejects(f.reader.read(0, 8, new AbortController().signal))
  await started
  f.reader.close()
  await pending
  await cancelled
})
