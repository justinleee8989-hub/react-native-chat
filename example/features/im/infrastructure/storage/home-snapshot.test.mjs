import assert from 'node:assert/strict'
import test from 'node:test'
import { createHomeSnapshots } from './home-snapshot.ts'
const config = { api: 'local-api', ws: 'local-ws', chat: 'local-chat' }
const conversation = { conversationID: 'one', conversationType: 1, showName: 'QA', unreadCount: 2 }
function fixture () {
  const data = new Map()
  return { data, cache: createHomeSnapshots({ getItem: async k => data.get(k) ?? null, setItem: async (k, v) => { data.set(k, v) }, removeItem: async k => { data.delete(k) } }) }
}
test('home snapshot is bounded, account/server scoped and contains no tokens', async () => {
  const { cache, data } = fixture()
  await cache.save('qa', config, Array.from({ length: 250 }, (_, i) => ({ ...conversation, conversationID: String(i) })))
  assert.equal((await cache.load('qa', config)).conversations.length, 200)
  assert.equal(await cache.load('other', config), undefined)
  assert.equal(await cache.load('qa', { ...config, api: 'other' }), undefined)
  assert.equal([...data.values()].some(v => v.includes('imToken')), false)
})
test('invalid snapshot and storage failures do not block authentication', async () => {
  const { cache, data } = fixture()
  await cache.save('qa', config, [conversation])
  for (const k of data.keys()) data.set(k, '{broken')
  assert.equal(await cache.load('qa', config), undefined)
  const failed = createHomeSnapshots({ getItem: async () => { throw Error('unavailable') }, setItem: async () => { throw Error('unavailable') }, removeItem: async () => {} })
  assert.equal(await failed.load('qa', config), undefined)
  await failed.save('qa', config, [conversation])
})
test('logout removal follows pending writes, so a queued snapshot cannot reappear', async () => {
  const { cache } = fixture()
  const write = cache.save('qa', config, [conversation])
  await cache.remove('qa', config)
  await write
  assert.equal(await cache.load('qa', config), undefined)
})

test('200 rows with long bounded previews fit the snapshot size budget', async () => {
  const { cache } = fixture()
  const rows = Array.from({ length: 200 }, (_, i) => ({ ...conversation, conversationID: String(i), latestMsg: 'x'.repeat(4096), ex: 'x'.repeat(4096) }))
  await cache.save('qa', config, rows)
  assert.equal((await cache.load('qa', config)).conversations.length, 200)
})

test('required save removes stale snapshot if replacing it fails', async () => {
  const data = new Map()
  let fail = false
  const cache = createHomeSnapshots({ getItem: async k => data.get(k) ?? null, setItem: async (k, v) => { if (fail) throw Error('quota'); data.set(k, v) }, removeItem: async k => { data.delete(k) } })
  await cache.save('qa', config, [conversation])
  fail = true
  await cache.save('qa', config, [], { required: true })
  assert.equal(await cache.load('qa', config), undefined)
})
test('required save reports failure when neither write nor removal is possible', async () => {
  const cache = createHomeSnapshots({ getItem: async () => null, setItem: async () => { throw Error('write blocked') }, removeItem: async () => { throw Error('remove blocked') } })
  await assert.rejects(cache.save('qa', config, [], { required: true }))
  await cache.save('qa', config, [])
})

test('never saves decrypted previews to the home snapshot', async () => {
  const { cache, data } = fixture()
  const plaintext = 'decrypted test preview'
  await cache.save('qa', config, [{
    ...conversation,
    latestMsg: JSON.stringify({ encryptedText: true, textElem: { content: plaintext } }),
  }])
  assert.equal((await cache.load('qa', config)).conversations[0].latestMsg, undefined)
  assert.equal([...data.values()].some(value => value.includes(plaintext)), false)
})


test('nested protected replies and unmarked encrypted drafts cannot enter the home cache', async () => {
  for (const message of [
    { protectedControl: { type: 'edit', target: 'one', text: 'private fixture' } },
    { protectedUpload: { uri: 'private fixture' } },
    { quoteElem: { quoteMessage: { encryptedText: true, textElem: { content: 'private fixture' } } } },
    { ex: JSON.stringify({ imRichReplyV1: { encryptedText: true, textElem: { content: 'private fixture' } } }) },
  ]) {
    const { cache, data } = fixture()
    await cache.save('qa', config, [{ ...conversation, latestMsg: JSON.stringify(message) }])
    assert.equal((await cache.load('qa', config)).conversations[0].latestMsg, undefined)
    assert.equal([...data.values()].some(value => value.includes('private fixture')), false)
  }
})

test('legacy protected previews are filtered on read without deleting the saved record', async () => {
  const { cache, data } = fixture()
  await cache.save('qa', config, [conversation])
  const key = [...data.keys()][0]
  const legacy = JSON.parse(data.get(key))
  legacy.conversations[0].latestMsg = JSON.stringify({ encryptedText: true, textElem: { content: 'old private fixture' } })
  const stored = JSON.stringify(legacy)
  data.set(key, stored)
  assert.equal((await cache.load('qa', config)).conversations[0].latestMsg, undefined)
  assert.equal(data.get(key), stored)
})

test('an encrypted chat is cached with the time of its last message, never the message', async () => {
  const { cache, data } = fixture()
  const latestMsg = JSON.stringify({ clientMsgID: 'm', sendTime: 1764000000000, contentType: 101, encryptedText: true, textElem: { content: 'secret words' } })
  await cache.save('qa', config, [{ ...conversation, latestMsg }])
  assert.equal([...data.values()].some(v => v.includes('secret words')), false)
  const [row] = (await cache.load('qa', config)).conversations
  assert.equal(row.latestMsg, undefined)
  assert.equal(row.snapshotTime, 1764000000000)
  // Saved again from the cached rows (before the live list arrives), the time stays.
  await cache.save('qa', config, [row])
  assert.equal((await cache.load('qa', config)).conversations[0].snapshotTime, 1764000000000)
})
