import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notifiedConversation } from './push-notice.ts'

test('a message notification opens its conversation', () => {
  assert.equal(notifiedConversation({ ex: '{"conversationID":"si_123_456"}' }), 'si_123_456')
  assert.equal(notifiedConversation({ ex: '{"conversationID":"sg_789"}' }), 'sg_789')
})

test('a call, an older sender or a broken ex opens no conversation', () => {
  for (const payload of [{ ex: '{"kind":"call"}' }, { ex: 'XIM' }, { ex: '' }, { ex: 3 }, {}, null, undefined,
    { ex: '{"conversationID":"../settings"}' }, { ex: '{"conversationID":42}' }])
    assert.equal(notifiedConversation(payload), undefined)
})
