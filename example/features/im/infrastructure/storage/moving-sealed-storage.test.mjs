import assert from 'node:assert/strict'
import test from 'node:test'
import { movingSealedStorage } from './moving-sealed-storage.ts'

const memory = () => {
  const map = new Map()
  return { map, getItem: async key => map.get(key) ?? null, setItem: async (key, value) => { map.set(key, value) }, removeItem: async key => { map.delete(key) } }
}

test('a value only in plain storage moves to sealed storage when read', async () => {
  const sealed = memory()
  const plain = memory()
  plain.map.set('draft', 'hello')
  const storage = movingSealedStorage(sealed, plain)
  assert.equal(await storage.getItem('draft'), 'hello')
  assert.equal(sealed.map.get('draft'), 'hello')
  assert.equal(plain.map.has('draft'), false)
})

test('writes go to sealed storage only, and removal clears both', async () => {
  const sealed = memory()
  const plain = memory()
  const storage = movingSealedStorage(sealed, plain)
  await storage.setItem('draft', 'new')
  assert.equal(plain.map.has('draft'), false)
  assert.equal(await storage.getItem('draft'), 'new')
  plain.map.set('draft', 'stale')
  await storage.removeItem('draft')
  assert.equal(sealed.map.has('draft'), false)
  assert.equal(plain.map.has('draft'), false)
  assert.equal(await storage.getItem('missing'), null)
})
