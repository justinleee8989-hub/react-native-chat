import assert from 'node:assert/strict'
import test from 'node:test'
import { openDesktopMedia } from './desktop-media.ts'

test('desktop seek cancellation crosses the callback boundary without transferring AbortSignal or keys', async () => {
  const token = 'a'.repeat(64)
  let begin, cancel, entered
  const started = new Promise(resolve => { entered = resolve })
  let signal
  const released = []
  const bridge = { version: 2, async open(metadata, read, stop) {
    assert.deepEqual(metadata, { size: 100, mime: 'video/mp4' })
    begin = read; cancel = stop
    return { token, uri: 'app://xim/__xim_e2ee_media/' + token }
  }, release: value => released.push(value) }
  const lease = await openDesktopMedia(bridge, { size: 100, mime: 'video/mp4' }, async (_start, _length, value) => {
    signal = value; entered()
    return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }))
  }, () => true)
  const pending = assert.rejects(begin(1, 0, 10))
  await started
  cancel(1)
  await pending
  assert.equal(signal.aborted, true)
  lease.close()
  assert.deepEqual(released, [token])
  await assert.rejects(begin(2, 10, 10))
})
test('a stale bridge fails before opening any desktop capability', async () => {
  await assert.rejects(openDesktopMedia({ version: 1, open: () => assert.fail('stale preload') }, { size: 1, mime: 'video/mp4' }, async () => new Uint8Array(1), () => true))
})
