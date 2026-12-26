import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { checkMemberIdentities, inspectContactSafety } from './contact-safety.ts'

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

test('members seen first are recorded, and a changed key is reported with whether it was verified', async () => {
  const records = store()
  assert.deepEqual(await checkMemberIdentities(records, 'alice', [{ userID: 'alice', sskPublic: key(1) }, { userID: 'bob', sskPublic: key(2) }]), [])
  assert.equal((await records.read('alice')), undefined, 'not this account itself')
  assert.equal((await records.read('bob')).verified, false)
  assert.deepEqual(await checkMemberIdentities(records, 'alice', [{ userID: 'bob', sskPublic: key(9) }]), [{ userID: 'bob', verified: false }])
  // The record stays as it was until the user decides.
  assert.equal((await records.read('bob')).ssk, '02'.repeat(32))
  await records.write('bob', { ssk: '02'.repeat(32), verified: true, previouslyVerified: false })
  assert.deepEqual(await checkMemberIdentities(records, 'alice', [{ userID: 'bob', sskPublic: key(9) }]), [{ userID: 'bob', verified: true }])
})

test('accepting a changed key records it, no longer verified', async () => {
  const records = store()
  await records.write('bob', { ssk: '07'.repeat(32), verified: true, previouslyVerified: false })
  const before = await inspectContactSafety(api, records, digests, 'alice', 'bob')
  assert.equal(before.changed, true)
  assert.equal(before.previouslyVerified, true)
  const accepted = await inspectContactSafety(api, records, digests, 'alice', 'bob', { accept: true })
  assert.deepEqual([accepted.changed, accepted.verified, accepted.previouslyVerified], [false, false, true])
  assert.deepEqual(await checkMemberIdentities(records, 'alice', [{ userID: 'bob', sskPublic: key(2) }]), [])
})
