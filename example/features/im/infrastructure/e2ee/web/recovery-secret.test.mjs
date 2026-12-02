import assert from 'node:assert/strict'
import test from 'node:test'
import { createRecoverySecretSlot, withRecoveryCode } from './recovery-secret.ts'

test('background or blur clears visible bytes and rejects late drafts', () => {
  const slot = createRecoverySecretSlot()
  const revision = slot.revision()
  const first = { code: Uint8Array.of(1, 2) }
  assert.ok(slot.accept(first, revision, () => true))
  slot.clear()
  assert.deepEqual(first.code, Uint8Array.of(0, 0))
  const late = { code: Uint8Array.of(3, 4) }
  assert.equal(slot.accept(late, revision, () => true), false)
  assert.deepEqual(late.code, Uint8Array.of(0, 0))
})
test('replacing a draft wipes the previous bytes and stale accounts cannot publish one', () => {
  const slot = createRecoverySecretSlot()
  const a = { code: Uint8Array.of(1) }
  const b = { code: Uint8Array.of(2) }
  slot.accept(a, slot.revision(), () => true)
  slot.accept(b, slot.revision(), () => true)
  assert.equal(a.code[0], 0)
  assert.equal(slot.accept({ code: Uint8Array.of(3) }, slot.revision(), () => false), false)
  slot.clear()
  assert.equal(b.code[0], 0)
})
test('recovery input bytes are cleared on success and failure', async () => {
  let captured
  await withRecoveryCode(' secret ', async code => { captured = code; assert.equal(new TextDecoder().decode(code), 'secret') })
  assert.ok(captured.every(value => value === 0))
  await assert.rejects(withRecoveryCode('secret', async code => { captured = code; throw new Error('unavailable') }), /unavailable/)
  assert.ok(captured.every(value => value === 0))
})
