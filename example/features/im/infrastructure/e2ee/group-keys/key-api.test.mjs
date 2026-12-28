import assert from 'node:assert/strict'
import test from 'node:test'
import { createKeyAPI } from './key-api.ts'

const auth = { baseURL: 'https://chat.example.test', session: { userID: 'alice', chatToken: 'test-only', imToken: '' }, current: () => true }
const base64 = bytes => Buffer.from(bytes).toString('base64')

test('a listed copy without a 32-byte commitment reads as one that commits to no key, and the others are kept', async t => {
  const copy = { conversationID: 'sg_team', userID: 'alice', version: 1, aekVersion: 1, wrap: base64(new Uint8Array(80).fill(1)) }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ errCode: 0, data: { copies: [
    { ...copy, keyCommitment: base64(new Uint8Array(32).fill(9)) },
    copy,
    { ...copy, version: 3, keyCommitment: base64(new Uint8Array(16)) },
  ] } }) }))
  const { copies } = await createKeyAPI(auth).groupList('xd_alice', 'sg_team')
  assert.deepEqual(copies.map(item => item.keyCommitment.length), [32, 0, 0])
})
