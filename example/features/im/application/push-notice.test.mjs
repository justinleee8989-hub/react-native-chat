import assert from 'node:assert/strict'
import { test } from 'node:test'
import { notifiedCall, notifiedConversation } from './push-notice.ts'

test('a message notification opens its conversation', () => {
  assert.equal(notifiedConversation({ ex: '{"conversationID":"si_123_456"}' }), 'si_123_456')
  assert.equal(notifiedConversation({ ex: '{"conversationID":"sg_789"}' }), 'sg_789')
})

test('a call, an older sender or a broken ex opens no conversation', () => {
  for (const payload of [{ ex: '{"kind":"call"}' }, { ex: 'XIM' }, { ex: '' }, { ex: 3 }, {}, null, undefined,
    { ex: '{"conversationID":"../settings"}' }, { ex: '{"conversationID":42}' }])
    assert.equal(notifiedConversation(payload), undefined)
})

test('a call\'s notification names its room, and says whether it still rings', () => {
  assert.deepEqual(notifiedCall({ ex: '{"kind":"call","room":"r1"}' }), { room: 'r1', ringing: true })
  assert.deepEqual(notifiedCall({ ex: '{"kind":"callEnded","room":"r1","outcome":"missed"}' }), { room: 'r1', ringing: false })
  assert.deepEqual(notifiedCall({ ex: '{"kind":"call"}' }), { room: undefined, ringing: true })
  for (const payload of [{ ex: '{"conversationID":"si_1_2"}' }, { ex: 'XIM' }, { ex: 'null' }, {}, null])
    assert.equal(notifiedCall(payload), undefined)
})
