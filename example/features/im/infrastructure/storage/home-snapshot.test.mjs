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

test('a decrypted preview is kept, for the list to show at once on the next start (the app seals the storage)', async () => {
  const { cache } = fixture()
  const latestMsg = JSON.stringify({ clientMsgID: 'm', sendTime: 1764000000000, contentType: 101, encryptedText: true, textElem: { content: 'decrypted words' } })
  await cache.save('qa', config, [{ ...conversation, latestMsg }])
  const [row] = (await cache.load('qa', config)).conversations
  assert.equal(row.latestMsg, latestMsg)
  assert.equal(row.snapshotTime, 1764000000000)
})

test('a long preview is kept shortened, its text cut by characters and the quoted message left out', async () => {
  const { cache } = fixture()
  const text = '长'.repeat(600) + '😀'.repeat(3000)
  // As decrypted: the ciphertext it came as is still on it.
  const latestMsg = JSON.stringify({ clientMsgID: 'm', sendTime: 1764000000000, contentType: 114, encryptedText: true, customElem: { data: 'c'.repeat(9000) },
    quoteElem: { text, quoteMessage: { clientMsgID: 'q', contentType: 101, textElem: { content: 'x'.repeat(5000) } } } })
  await cache.save('qa', config, [{ ...conversation, latestMsg }])
  const [row] = (await cache.load('qa', config)).conversations
  const kept = JSON.parse(row.latestMsg)
  assert.equal(kept.quoteElem.text, '长'.repeat(512))
  assert.equal(kept.quoteElem.quoteMessage, undefined)
  assert.equal(kept.customElem, undefined)
  assert.equal(kept.clientMsgID, 'm')
  assert.equal(row.snapshotTime, 1764000000000)
  const emoji = JSON.stringify({ clientMsgID: 'e', sendTime: 1, contentType: 101, textElem: { content: '😀'.repeat(3000) } })
  await cache.save('qa', config, [{ ...conversation, latestMsg: emoji }])
  // 512 whole emoji, none cut in half.
  assert.equal(JSON.parse((await cache.load('qa', config)).conversations[0].latestMsg).textElem.content, '😀'.repeat(512))
})

test('a preview still too long once shortened is dropped, and the row keeps the time of its last message', async () => {
  const { cache } = fixture()
  const latestMsg = JSON.stringify({ clientMsgID: 'm', sendTime: 1764000000000, contentType: 101, textElem: { content: 'short' }, ex: 'x'.repeat(5000) })
  await cache.save('qa', config, [{ ...conversation, latestMsg }])
  const [row] = (await cache.load('qa', config)).conversations
  assert.equal(row.latestMsg, undefined)
  assert.equal(row.snapshotTime, 1764000000000)
  // Saved again from the cached rows (before the live list arrives), the time stays.
  await cache.save('qa', config, [row])
  assert.equal((await cache.load('qa', config)).conversations[0].snapshotTime, 1764000000000)
})

test('read counts are kept for the conversations kept, bounded, and a malformed one is dropped', async () => {
  const { cache, data } = fixture()
  const many = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`m${i}`, { readCount: i, unreadCount: 1 }]))
  await cache.save('qa', config, [conversation], { readInfo: { one: many, gone: { m: { readCount: 1, unreadCount: 0 } } } })
  const loaded = await cache.load('qa', config)
  assert.deepEqual(Object.keys(loaded.readInfo), ['one'])
  assert.deepEqual(Object.keys(loaded.readInfo.one), ['m4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10', 'm11'])
  assert.deepEqual(loaded.readInfo.one.m11, { readCount: 11, unreadCount: 1 })
  for (const k of data.keys()) {
    const value = JSON.parse(data.get(k))
    value.readInfo = { one: { bad: { readCount: -1, unreadCount: 0 }, worse: 'x', good: { readCount: 2, unreadCount: 0 } } }
    data.set(k, JSON.stringify(value))
  }
  assert.deepEqual((await cache.load('qa', config)).readInfo, { one: { good: { readCount: 2, unreadCount: 0 } } })
  await cache.save('qa', config, [conversation])
  assert.equal((await cache.load('qa', config)).readInfo, undefined)
})
