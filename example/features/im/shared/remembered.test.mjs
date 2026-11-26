import assert from 'node:assert/strict'
import test from 'node:test'
import { rememberedValue } from './remembered.ts'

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
