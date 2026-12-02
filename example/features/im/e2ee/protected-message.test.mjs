import assert from 'node:assert/strict'
import test from 'node:test'
import { requireUnprotectedMessage, requiresEncryptedTransport } from './protected-message.ts'

const blocked = error => error.key === 'e2ee.messageUnsupported'

test('all protected draft and received-message markers reject ordinary transport', () => {
  for (const key of ['encryptedText', 'encryptedPending', 'encryptedUnavailable', 'encryptedForward', 'encryptedAttachment', 'encryptedControl', 'protectedControl', 'protectedUpload']) {
    const message = Object.freeze({ clientMsgID: 'message', [key]: true })
    assert.equal(requiresEncryptedTransport(message), true, key)
    assert.throws(() => requireUnprotectedMessage(message), blocked)
  }
})

test('nested quotes, rich replies and encrypted wire envelopes remain protected', () => {
  for (const message of [
    { quoteElem: { quoteMessage: { quoteElem: { quoteMessage: { encryptedText: true } } } } },
    { ex: JSON.stringify({ imRichReplyV1: { quoteElem: { quoteMessage: { encryptedAttachment: {} } } } }) },
    { customElem: { data: JSON.stringify({ e2ee: 1, ciphertext: 'fixture' }) } },
  ]) {
    const before = JSON.stringify(message)
    assert.throws(() => requireUnprotectedMessage(message), blocked)
    assert.equal(JSON.stringify(message), before)
  }
})

test('ordinary legacy content and opaque extensions remain sendable', () => {
  for (const message of [
    { textElem: { content: 'ordinary' } },
    { ex: 'opaque vendor extension', customElem: { data: 'opaque custom data' } },
    { ex: JSON.stringify({ imRichReplyV1: { textElem: { content: 'ordinary reply' } } }) },
    { customElem: { data: JSON.stringify({ kind: 'card' }) } },
  ]) {
    assert.equal(requiresEncryptedTransport(message), false)
    assert.doesNotThrow(() => requireUnprotectedMessage(message))
  }
})

test('cyclic, deeply nested and oversized metadata fail closed', () => {
  const cycle = {}
  cycle.quoteElem = { quoteMessage: cycle }
  let deep = {}
  for (let i = 0; i < 33; i++) deep = { quoteElem: { quoteMessage: deep } }
  for (const message of [cycle, deep, { ex: 'x'.repeat(1024 * 1024 + 1) }])
    assert.throws(() => requireUnprotectedMessage(message), blocked)
})
