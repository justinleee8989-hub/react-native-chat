import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { declined, keyringUnavailable, requestFailure } from '../../features/im/infrastructure/e2ee/desktop-vault/errors.ts'
import { keyFailures } from '../../features/im/infrastructure/e2ee/group-keys/keys-port.ts'
import { vaultMethods } from '../../features/im/infrastructure/e2ee/desktop-vault/vault.ts'

// The shell keeps its own copies of the vault's method list and failure tags (it ships without
// features/): these keep them equal to the TypeScript sources.
const require = createRequire(import.meta.url)
const { methods } = require('./vault-host.cjs')
const { failureOf } = require('./vault-service.cjs')

test('the vault host accepts exactly the vault\'s methods', () => {
  assert.deepEqual([...methods].sort(), [...vaultMethods].sort())
})

test('every failure tag the page knows reaches it, anything else is Invalid', () => {
  const tags = [...keyFailures, declined, keyringUnavailable, requestFailure(0), requestFailure(1234567890)]
  assert.ok(tags.length > 5)
  for (const tag of tags)
    assert.equal(failureOf(new Error(tag)), tag)
  for (const other of ['Unknown', 'Request:', 'Request:12345678901', 'Request:x', '/Users/me/secret', ''])
    assert.equal(failureOf(new Error(other)), 'Invalid')
  assert.equal(failureOf('Declined'), 'Invalid')
})
