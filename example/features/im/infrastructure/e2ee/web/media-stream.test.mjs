import assert from 'node:assert/strict'
import test from 'node:test'
import { authenticatedMediaResponse } from './media-stream.ts'

function fixture (size = 2 * 65536 + 5) {
  const state = { current: true, calls: [], buffers: [] }
  const controller = new AbortController()
  const source = {
    size, mime: 'video/mp4', current: () => state.current,
    async read (start, length, signal) {
      state.calls.push({ start, length, signal })
      const bytes = Uint8Array.from({ length }, (_, index) => (start + index) % 251)
      state.buffers.push(bytes)
      return bytes.buffer
    },
  }
  const response = (headers = {}, method = 'GET') => authenticatedMediaResponse(source, { method, headers: new Headers(headers), signal: controller.signal })
  return { state, source, controller, response }
}

const tick = () => new Promise(resolve => setImmediate(resolve))

test('reads authenticated chunks on demand without prefetch and transfers their ownership', async () => {
  const env = fixture()
  const response = env.response()
  await tick()
  assert.equal(env.state.calls.length, 0)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('Cache-Control'), 'no-store, private')
  assert.equal(response.headers.get('Content-Length'), String(env.source.size))
  const reader = response.body.getReader()
  const first = await reader.read()
  assert.equal(first.value.byteLength, 65536)
  assert.equal(first.value[1], 1)
  assert.equal(env.state.buffers[0].byteLength, 0)
  await tick()
  assert.equal(env.state.calls.length, 1)
  const second = await reader.read()
  const last = await reader.read()
  assert.equal(second.value[0], 65536 % 251)
  assert.equal(last.value.byteLength, 5)
  assert.equal((await reader.read()).done, true)
  assert.deepEqual(env.state.calls.map(({ start, length }) => [start, length]), [[0, 65536], [65536, 65536], [131072, 5]])
})

test('supports bounded, suffix and open-ended requests, with no multipart amplification', async () => {
  for (const [range, start, length] of [
    ['bytes=3-7', 3, 5], ['bytes=95-', 95, 5], ['bytes=-4', 96, 4],
    ['bytes=-999999999999999999999999', 0, 100], ['bytes=98-999999999999999999999999', 98, 2],
  ]) {
    const env = fixture(100)
    const response = env.response({ Range: range })
    assert.equal(response.status, 206)
    assert.equal(response.headers.get('Content-Range'), `bytes ${start}-${start + length - 1}/100`)
    assert.equal((await response.arrayBuffer()).byteLength, length)
    assert.equal(env.state.calls[0].start, start)
  }
  for (const range of ['bytes=100-', 'bytes=7-3', 'bytes=-0', 'bytes=-', 'bytes=1-2,5-6', 'bytes=a-b', 'bytes=1-2x', 'bytes=' + '9'.repeat(129) + '-']) {
    const env = fixture(100)
    const response = env.response({ Range: range })
    assert.equal(response.status, 416)
    assert.equal(response.headers.get('Content-Range'), 'bytes */100')
    assert.equal(env.state.calls.length, 0)
  }
})

test('HEAD ignores range without decryption and If-Range cannot match an absent validator', async () => {
  const env = fixture(100)
  const head = env.response({ Range: 'bytes=1-4' }, 'HEAD')
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('Content-Length'), '100')
  assert.equal(head.body, null)
  assert.equal(env.state.calls.length, 0)
  const full = env.response({ Range: 'bytes=1-4', 'If-Range': '"old"' })
  assert.equal(full.status, 200)
  assert.equal((await full.arrayBuffer()).byteLength, 100)
  const rejected = env.response({}, 'POST')
  assert.equal(rejected.status, 405)
  assert.equal(rejected.headers.get('Allow'), 'GET, HEAD')
})

test('never serves active content types from attachment metadata', async () => {
  const env = fixture(4)
  env.source.mime = 'text/html'
  const response = env.response({}, 'HEAD')
  assert.equal(response.headers.get('Content-Type'), 'application/octet-stream')
  assert.equal(response.headers.get('X-Content-Type-Options'), 'nosniff')
  assert.equal(response.headers.get('Cross-Origin-Resource-Policy'), 'same-origin')
})

test('authentication failure ends playback without emitting the rejected chunk', async () => {
  const env = fixture()
  const read = env.source.read
  env.source.read = (start, length, signal) => {
    if (start > 0)
      throw new Error('internal key or URL must not be exposed')
    return read(start, length, signal)
  }
  const reader = env.response().body.getReader()
  assert.equal((await reader.read()).value.length, 65536)
  await assert.rejects(reader.read(), /^Error: Encrypted media stream is unavailable$/)
  assert.equal(env.state.calls[0].signal.aborted, true)
})

for (const mode of ['cancel', 'abort', 'account']) {
  test(`${mode} during decryption discards and wipes late plaintext`, async () => {
    const env = fixture(4)
    let complete
    let decryptSignal
    const plaintext = Uint8Array.of(1, 2, 3, 4)
    env.source.read = (_, __, signal) => {
      decryptSignal = signal
      return new Promise(resolve => { complete = resolve })
    }
    const reader = env.response().body.getReader()
    const first = reader.read()
    // Register the rejection observer before an abort can settle the read.
    const rejected = mode !== 'cancel' ? assert.rejects(first, /unavailable/) : undefined
    await tick()
    if (mode === 'cancel')
      await reader.cancel()
    else if (mode === 'abort')
      env.controller.abort()
    else
      env.state.current = false
    complete(plaintext.buffer)
    if (rejected)
      await rejected
    else
      assert.equal((await first).done, true)
    await tick()
    assert.equal(decryptSignal.aborted, true)
    assert.deepEqual(plaintext, Uint8Array.of(0, 0, 0, 0))
  })
}

test('rejects and wipes authenticated buffers with unexpected lengths', async () => {
  const env = fixture(4)
  const plaintext = Uint8Array.of(1, 2, 3)
  env.source.read = async () => plaintext.buffer
  await assert.rejects(env.response().arrayBuffer(), /unavailable/)
  assert.deepEqual(plaintext, Uint8Array.of(0, 0, 0))
})

test('fails closed before publishing metadata for inactive sessions', () => {
  const env = fixture(4)
  env.state.current = false
  assert.throws(() => env.response(), /unavailable/)
  env.state.current = true
  env.controller.abort()
  assert.throws(() => env.response(), /unavailable/)
  assert.equal(env.state.calls.length, 0)
})
