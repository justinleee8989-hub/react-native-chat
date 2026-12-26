import assert from 'node:assert/strict'
import test from 'node:test'
import { createMediaObjectAccess } from './media-object-access.ts'

const apiURL = 'https://api.example.test/im'
const source = `${apiURL}/object/opaque/file.bin`
const direct = 'https://objects.example.test/ciphertext?signature=fixture'
const media = () => ({ kind: 'file', url: source, size: 80, key: 'fixture-key', noncePrefix: 'fixture-nonce', name: 'private.bin', mime: 'application/octet-stream' })
function fixture (override = {}) {
  const calls = []
  let active = true
  const options = { apiURL, token: 'fixture-token', current: () => active, fetch: async (url, init) => {
    calls.push({ url, init })
    return { ok: true, json: async () => ({ errCode: 0, data: { url: direct, expireTime: Date.now() + 3600000 } }) }
  }, ...override }
  return { calls, options, resolve: createMediaObjectAccess(options), invalidate: () => { active = false } }
}

test('resolves only through the configured API and preserves the stored descriptor', async () => {
  const f = fixture(), original = media()
  const value = await f.resolve(original)
  assert.equal(value.url, direct)
  assert.equal(original.url, source)
  assert.equal(value.key, original.key)
  assert.equal(f.calls[0].url, `${apiURL}/object/access_url`)
  assert.deepEqual(JSON.parse(f.calls[0].init.body), { name: 'opaque/file.bin' })
  assert.equal(f.calls[0].init.headers.token, 'fixture-token')
  assert.equal(f.calls[0].init.credentials, 'omit')
  assert.equal(f.calls[0].init.redirect, 'error')
  f.options.apiURL = 'https://other.example.test'
  f.options.token = 'replacement-token'
  await f.resolve({ ...media(), url: `${source}-next` })
  assert.equal(f.calls[1].url, `${apiURL}/object/access_url`)
  assert.equal(f.calls[1].init.headers.token, 'fixture-token')
})

test('direct ciphertext or a foreign object-like URL never receives the IM token', async () => {
  const f = fixture()
  for (const url of [direct, 'https://foreign.example.test/im/object/a', 'https://api.example.test/im/object-other/a'])
    assert.equal((await f.resolve({ ...media(), url })).url, url)
  assert.equal(f.calls.length, 0)
})

test('thumbnail resolution changes only the selected ephemeral URL', async () => {
  const f = fixture(), input = { ...media(), thumb: `${source}-thumb`, thumbSize: 40 }
  const result = await f.resolve(input, 'thumbnail')
  assert.equal(result.thumb, direct)
  assert.equal(result.url, source)
  assert.equal(input.thumb, `${source}-thumb`)
  await assert.rejects(f.resolve(media(), 'thumbnail'))
})

test('cache uses monotonic time and refreshes access after its bounded lifetime', async t => {
  let clock = 100
  t.mock.method(performance, 'now', () => clock)
  const f = fixture()
  await f.resolve(media())
  clock += 59999
  await f.resolve(media())
  assert.equal(f.calls.length, 1)
  clock += 2
  await f.resolve(media())
  assert.equal(f.calls.length, 2)
})

test('cache is bounded and eviction causes a fresh authenticated lookup', async () => {
  const f = fixture()
  for (let i = 0; i < 33; i++)
    await f.resolve({ ...media(), url: `${source}-${i}` })
  await f.resolve({ ...media(), url: `${source}-0` })
  assert.equal(f.calls.length, 34)
})

for (const url of ['http://objects.example.test/a', 'https://user:pass@objects.example.test/a', `${direct}#fragment`, source]) {
  test(`rejects an unsafe or unresolved returned URL ${url}`, async () => {
    const f = fixture({ fetch: async () => ({ ok: true, json: async () => ({ errCode: 0, data: { url, expireTime: Date.now() + 60000 } }) }) })
    await assert.rejects(f.resolve(media()))
  })
}

test('rejects malformed or transformed object names before sending credentials', async () => {
  const f = fixture()
  for (const url of [`${apiURL}/object/`, `${source}?type=image`, `${source}%00`, `${source}%ZZ`])
    await assert.rejects(f.resolve({ ...media(), url }))
  assert.equal(f.calls.length, 0)
})

test('account invalidation while parsing the API response publishes no URL', async () => {
  let finish
  const f = fixture({ fetch: async () => ({ ok: true, json: () => new Promise(resolve => { finish = resolve }) }) })
  const task = f.resolve(media())
  await new Promise(resolve => setImmediate(resolve))
  f.invalidate()
  finish({ errCode: 0, data: { url: direct, expireTime: Date.now() + 60000 } })
  await assert.rejects(task, /no longer active/)
})

test('cancellation aborts only the pending object access and refuses late success', async () => {
  let finish, signal
  const f = fixture({ fetch: async (_url, init) => {
    signal = init.signal
    return new Promise(resolve => { finish = resolve })
  } })
  const controller = new AbortController()
  const task = f.resolve(media(), 'original', controller.signal)
  controller.abort()
  assert.equal(signal.aborted, true)
  finish({ ok: true, json: async () => ({ errCode: 0, data: { url: direct, expireTime: Date.now() + 60000 } }) })
  await assert.rejects(task, /no longer active/)
})

test('failed access is not cached and a later explicit retry can resolve', async () => {
  let attempts = 0
  const f = fixture({ fetch: async () => ({ ok: true, json: async () => ++attempts === 1 ? { errCode: 500 } : { errCode: 0, data: { url: direct, expireTime: Date.now() + 60000 } } }) })
  await assert.rejects(f.resolve(media()))
  assert.equal((await f.resolve(media())).url, direct)
  assert.equal(attempts, 2)
})

test('plain http objects are accepted only when the app itself uses a plain http API', async () => {
  const local = 'http://127.0.0.1:10002'
  const stored = `${local}/object/opaque/photo.bin`
  const returned = 'http://127.0.0.1:10005/openim/ciphertext?signature=fixture'
  const f = fixture({ apiURL: local, fetch: async (url, init) => {
    f.calls.push({ url, init })
    return { ok: true, json: async () => ({ errCode: 0, data: { url: returned, expireTime: Date.now() + 3600000 } }) }
  } })
  assert.equal((await f.resolve({ ...media(), url: stored })).url, returned)
  assert.equal(f.calls[0].url, `${local}/object/access_url`)
  // The same descriptor stays refused by an app on an https API.
  await assert.rejects(fixture().resolve({ ...media(), url: stored }), /Invalid encrypted object URL/)
})

test('mediaURLProtocols allows http only for a plain http API', async () => {
  const { mediaURLProtocols } = await import('./media-object-access.ts')
  assert.deepEqual(mediaURLProtocols('https://im.example.test/im-api'), ['https:'])
  assert.deepEqual(mediaURLProtocols('http://127.0.0.1:10002'), ['https:', 'http:'])
  assert.deepEqual(mediaURLProtocols(undefined), ['https:'])
  assert.deepEqual(mediaURLProtocols('not a url'), ['https:'])
})
