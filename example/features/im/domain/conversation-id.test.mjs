import assert from 'node:assert/strict'
import test from 'node:test'
import { conversationSource, directConversationID } from './conversation-id.ts'

// Expected IDs follow OpenIM's Go sort.Strings, not JavaScript Array.sort.
const pairs = [
  ['alice', 'bob'],
  ['alice', 'alice_phone'],
  ['A', 'a'],
  ['e\u0301', '\u00e9'],
  ['\ue000', '\u{10000}'],
  ['same_\ue000', 'same_\u{10000}'],
  ['\u{10000}', '\u{1f600}'],
  ['\u{1f600}', '\u{1f600}_phone'],
]
for (const [first, second] of pairs) {
  test(`direct conversation preserves OpenIM byte ordering for ${JSON.stringify([first, second])}`, () => {
    const expected = `si_${first}_${second}`
    assert.equal(directConversationID(first, second), expected)
    assert.equal(directConversationID(second, first), expected)
    assert.equal(Buffer.compare(Buffer.from(first), Buffer.from(second)) < 0, true)
  })
}
test('direct conversation keeps identical IDs unchanged', () => {
  assert.equal(directConversationID('same', 'same'), 'si_same_same')
})

test('a conversation is looked up by its group or by the other user of a direct chat', () => {
  assert.deepEqual(conversationSource('sg_123', 'me'), { sourceID: '123', sessionType: 3 })
  assert.deepEqual(conversationSource(directConversationID('me', 'bob'), 'me'), { sourceID: 'bob', sessionType: 1 })
  assert.deepEqual(conversationSource(directConversationID('alice', 'alice_phone'), 'alice'), { sourceID: 'alice_phone', sessionType: 1 })
  assert.deepEqual(conversationSource(directConversationID('alice', 'alice_phone'), 'alice_phone'), { sourceID: 'alice', sessionType: 1 })
  // Not this account's chat, a misordered ID, or another kind of conversation: nothing to look up.
  assert.equal(conversationSource(directConversationID('bob', 'carol'), 'me'), undefined)
  assert.equal(conversationSource('si_me_alice', 'me'), undefined)
  assert.equal(conversationSource('sg_', 'me'), undefined)
  assert.equal(conversationSource('sn_notice', 'me'), undefined)
})
