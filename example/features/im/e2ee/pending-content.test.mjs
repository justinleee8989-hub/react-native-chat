import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeMessages } from '../domain/model.ts'
import { orderPending } from './pending-content.ts'

test('an unsent message read back from the outbox keeps its place at the time it was written', () => {
  const history = [
    { clientMsgID: 'before', sendTime: 1000, seq: 1, status: 2 },
    { clientMsgID: 'after', sendTime: 5000, seq: 2, status: 2 },
  ]
  const pending = orderPending([
    { clientMsgID: 'late', createTime: 3000, sendTime: 3000, status: 3 },
    { clientMsgID: 'early', createTime: 2000, sendTime: 2000, status: 3 },
  ], 9000)
  assert.deepEqual(pending.map(message => [message.clientMsgID, message.sendTime]), [['early', 2000], ['late', 3000]])
  // Newest first: a message sent after the failed ones stays below them in the chat.
  assert.deepEqual(mergeMessages(history, pending).map(message => message.clientMsgID), ['after', 'late', 'early', 'before'])
})

test('an unsent message with no time of its own goes with the newest', () => {
  assert.equal(orderPending([{ clientMsgID: 'x', sendTime: 0 }], 9000)[0].sendTime, 9000)
})
