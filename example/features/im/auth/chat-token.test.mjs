import assert from 'node:assert/strict'
import test from 'node:test'
import { onChatTokenRefused, reportChatTokenError } from './chat-token.ts'

test('only a numeric token error is reported, with the refused token, until the listener goes', () => {
  const refused = []
  const stop = onChatTokenRefused(token => refused.push(token))
  // Another server error, or a code that is not a number (a malformed reply), is not a refusal.
  for (const code of [20004, 1500, 1508, '1501', undefined, null])
    reportChatTokenError('chat-now', code)
  assert.deepEqual(refused, [])
  reportChatTokenError('chat-before', 1501)
  reportChatTokenError('chat-now', 1507)
  assert.deepEqual(refused, ['chat-before', 'chat-now'])
  stop()
  reportChatTokenError('chat-now', 1501)
  assert.equal(refused.length, 2)
})
