import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { inspectContactSafety } from './contact-safety.ts'

const key = fill => new Uint8Array(32).fill(fill)
const api = { accountPublic: async ids => ids.map(userID => ({ userID, sskPublic: key(userID === 'alice' ? 1 : 2) })) }
const store = () => {
  const records = new Map()
  return { read: async peer => records.get(peer), write: async (peer, record) => { records.set(peer, record) } }
}
// The platform's digests, as React Native passes them: no crypto.subtle (2026-12-12).
const digests = {
  sha256: async bytes => new Uint8Array(createHash('sha256').update(bytes).digest()),
  sha512: async bytes => new Uint8Array(createHash('sha512').update(bytes).digest()),
}

test('the safety number comes from the digests passed in, the same on both sides, without crypto.subtle', async () => {
  // Hidden by an own property over the prototype's getter, removed after.
  Object.defineProperty(globalThis.crypto, 'subtle', { value: undefined, configurable: true })
  try {
    const mine = await inspectContactSafety(api, store(), digests, 'alice', 'bob')
    const theirs = await inspectContactSafety(api, store(), digests, 'bob', 'alice')
    assert.match(mine.decimal, /^\d{60}$/)
    assert.equal(mine.decimal, theirs.decimal)
    assert.equal(mine.qrPayload, theirs.qrPayload)
  } finally {
    delete globalThis.crypto.subtle
  }
})
