import assert from 'node:assert/strict'
import test from 'node:test'
import { lazyKeys } from './lazy-keys.ts'

test('the lazy native keys load once and do not offer the methods only a key vault has', async () => {
  let loads = 0
  const keys = lazyKeys(async () => {
    loads++
    return { generateKey: async () => new Uint8Array([1, 2]) }
  })
  // Callers test for these (group-keys.ts commits, session.ts revealRecoveryCode): a function here
  // sent the phones down the vault's path, to a method the native module does not have.
  assert.equal(keys.groupKeyCommitment, undefined)
  assert.equal(keys.revealRecoveryCode, undefined)
  assert.equal(loads, 0)
  assert.deepEqual(await keys.generateKey(), new Uint8Array([1, 2]))
  assert.deepEqual(await keys.generateKey(), new Uint8Array([1, 2]))
  assert.equal(loads, 1)
})
