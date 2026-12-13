import assert from 'node:assert/strict'
import test from 'node:test'
import { forgetRemembered, rememberedByKey, rememberedValue } from './remembered.ts'

test('a remembered value is read back only by the account that kept it', () => {
  const remembered = rememberedValue()
  assert.equal(remembered.get('a:token'), undefined)
  remembered.set('a:token', { friends: 3 })
  assert.deepEqual(remembered.get('a:token'), { friends: 3 })
  assert.equal(remembered.get('b:token'), undefined)
  remembered.set('b:token', { friends: 1 })
  assert.equal(remembered.get('a:token'), undefined, 'another account clears what was kept')
})

test('a persisted value is read back from the device by the same user, with a new token too', async () => {
  const saved = new Map()
  const storage = { getItem: async key => saved.get(key) ?? null, setItem: async (key, value) => { saved.set(key, value) } }
  rememberedValue({ name: 'calls', storage }).set('a:token', [1, 2])
  await new Promise(resolve => setImmediate(resolve))
  // A cold start: nothing in memory.
  const cold = rememberedValue({ name: 'calls', storage })
  assert.equal(cold.get('a:token2'), undefined)
  assert.deepEqual(await cold.load('a:token2'), [1, 2])
  assert.deepEqual(cold.get('a:token2'), [1, 2])
  assert.equal(await rememberedValue({ name: 'calls', storage }).load('b:token'), undefined)
  assert.equal(await rememberedValue({ name: 'other', storage }).load('a:token'), undefined)
})

test('an unreadable saved value is no value', async () => {
  const storage = { getItem: async () => '{', setItem: async () => {} }
  assert.equal(await rememberedValue({ name: 'calls', storage }).load('a:token'), undefined)
})

test('signing out forgets what was kept for that user only, in memory and on the device', async () => {
  const saved = new Map([['openim-kept-v1:me:b', '1'], ['other:a', '2']])
  const storage = {
    getItem: async key => saved.get(key) ?? null,
    setItem: async (key, value) => { saved.set(key, value) },
    getAllKeys: async () => [...saved.keys()],
    removeMany: async keys => { keys.forEach(key => saved.delete(key)) },
  }
  const calls = rememberedValue({ name: 'calls', storage })
  calls.set('a:token', [1])
  await new Promise(resolve => setImmediate(resolve))
  await forgetRemembered(storage, 'a')
  assert.equal(calls.get('a:token'), undefined)
  assert.equal(await calls.load('a:token'), undefined)
  assert.deepEqual([...saved.keys()].sort(), ['openim-kept-v1:me:b', 'other:a'])
})

test('a device read that signing out overtook keeps nothing', async () => {
  let answer
  const storage = {
    getItem: () => new Promise(resolve => { answer = resolve }),
    setItem: async () => {},
    getAllKeys: async () => [],
    removeMany: async () => {},
  }
  const me = rememberedValue({ name: 'me', storage })
  const reading = me.load('c:token')
  await forgetRemembered(storage, 'c')
  answer(JSON.stringify({ name: 'old' }))
  assert.equal(await reading, undefined)
  assert.equal(me.get('c:token'), undefined)
})

test('the device is asked once whether it has anything for an account', async () => {
  let reads = 0
  const storage = { getItem: async () => { reads += 1; return null }, setItem: async () => {} }
  const calls = rememberedValue({ name: 'calls', storage })
  assert.equal(await calls.load('d:token'), undefined)
  assert.equal(await calls.load('d:token'), undefined)
  assert.equal(reads, 1)
  // Saved since: the device is asked again once memory holds another account.
  calls.set('d:token', [1])
  calls.set('e:token', [2])
  await calls.load('d:token')
  assert.equal(reads, 2)
})

test('an account switched back to reads its saved values again, and its next save keeps them', async () => {
  const saved = new Map([['openim-kept-v1:people:a', JSON.stringify([['p1', 1], ['p2', 2]])]])
  const storage = { getItem: async key => saved.get(key) ?? null, setItem: async (key, value) => { saved.set(key, value) } }
  const people = rememberedByKey(100, { name: 'people', storage })
  assert.equal(await people.load('a:token', 'p1'), 1)
  people.set('b:token', 'x', 9)
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.equal(await people.load('a:token', 'p2'), 2)
  people.set('a:token', 'p3', 3)
  await new Promise(resolve => setTimeout(resolve, 350))
  assert.deepEqual(new Map(JSON.parse(saved.get('openim-kept-v1:people:a'))), new Map([['p1', 1], ['p2', 2], ['p3', 3]]))
  assert.deepEqual(JSON.parse(saved.get('openim-kept-v1:people:b')), [['x', 9]])
})

test('a device read that another account overtook keeps nothing for either', async () => {
  let finish
  const storage = { getItem: () => new Promise(resolve => { finish = () => resolve(JSON.stringify([['p1', 1]])) }), setItem: async () => {} }
  const people = rememberedByKey(100, { name: 'people', storage })
  const reading = people.load('a:token', 'p1')
  people.set('b:token', 'x', 9)
  finish()
  assert.equal(await reading, undefined)
  assert.equal(people.get('b:token', 'x'), 9)
})
