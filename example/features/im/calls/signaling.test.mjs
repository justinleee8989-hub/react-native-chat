import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeSignal, parseSignal } from './signaling.ts'

// How a call's chat line is written: the record of how it ended, and old calls' invitations in history.
const invitation = { room: 'imcall-33333333-3333-4333-8333-333333333333', expires: 46_000, kind: 'invite', name: 'Peer' }

test('signal parsing enforces exact marker, safe expiry, allowed kinds, valid rooms, and bounded names', () => {
  assert.equal(parseSignal('ordinary text'), undefined)
  assert.equal(parseSignal(encodeSignal({ ...invitation, expires: Number.MAX_SAFE_INTEGER + 1 })), undefined)
  assert.equal(parseSignal(encodeSignal({ ...invitation, kind: '__proto__' })), undefined)
  assert.equal(parseSignal(encodeSignal({ ...invitation, room: 'imcall-not-a-uuid' })), undefined)

  const parsed = parseSignal(encodeSignal({ ...invitation, name: 'x'.repeat(100) }))
  assert.equal(parsed.name.length, 80)
})
