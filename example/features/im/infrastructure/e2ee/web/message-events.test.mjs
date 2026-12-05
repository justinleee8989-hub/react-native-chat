import assert from 'node:assert/strict'
import test from 'node:test'
import { UnverifiedMessageError } from '../group-keys/group-keys.ts'
import { createWebMessageEvents } from './message-events.ts'

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const message = (id, seq = 1) => ({ clientMsgID: id, seq, sendTime: seq, contentType: 110, customElem: { data: '{}' } })
const tick = () => new Promise(resolve => setImmediate(resolve))
test('event projection orders ratchets while retaining UI order and captures caller input', async () => {
  const gate = deferred()
  const calls = []
  const values = []
  const events = createWebMessageEvents({ receive: async row => { calls.push(row.clientMsgID); await gate.promise; return { ...row, decrypted: true } } }, () => true)
  const rows = [message('new', 2), message('old', 1)]
  events.deliver('onRecvNewMessages', rows, value => values.push(value))
  rows[1].clientMsgID = 'changed'
  await tick()
  assert.deepEqual(calls, ['old'])
  gate.resolve()
  await tick()
  assert.deepEqual(calls, ['old', 'new'])
  assert.deepEqual(values[0].map(row => row.clientMsgID), ['new', 'old'])
})
test('conversation previews never fan out more than one worker operation', async () => {
  let inFlight = 0
  let maximum = 0
  const events = createWebMessageEvents({ receive: async row => { inFlight++; maximum = Math.max(maximum, inFlight); await tick(); inFlight--; return row } }, () => true)
  const rows = Array.from({ length: 10 }, (_, index) => ({ conversationID: 'sg_team', latestMsg: JSON.stringify(message(String(index))) }))
  const values = await events.conversations(rows)
  assert.equal(values.length, 10)
  assert.equal(maximum, 1)
})
test('account invalidation suppresses late decryptions and later callbacks', async () => {
  const gate = deferred()
  const values = []
  let current = true
  const events = createWebMessageEvents({ receive: async row => { await gate.promise; return row } }, () => current)
  events.deliver('onRecvNewMessage', message('late'), value => values.push(value))
  await tick()
  current = false
  gate.resolve()
  await tick()
  assert.deepEqual(values, [])
  await assert.rejects(events.messages([message('later')]), /account changed/)
})
test('malformed clone does not reserve capacity; failures retain unavailable wire records', async () => {
  const values = []
  const events = createWebMessageEvents({ receive: async () => { throw new Error('not available') } }, () => true)
  events.deliver('onRecvNewMessage', { ...message('bad'), uncloneable: () => {} }, value => values.push(value))
  events.deliver('onRecvNewMessage', message('retry'), value => values.push(value))
  await tick()
  assert.equal(values.length, 1)
  assert.equal(values[0].clientMsgID, 'retry')
  assert.equal(values[0].encryptedUnavailable, true)
})
test('a throwing UI listener does not replay a successfully decrypted batch', async () => {
  let deliveries = 0
  const events = createWebMessageEvents({ receive: async row => row }, () => true)
  events.deliver('onRecvNewMessage', message('once'), () => { deliveries++; throw new Error('UI failed') })
  await tick()
  assert.equal(deliveries, 1)
})
test('a message that failed its check is marked so, apart from one that may open later', async () => {
  const events = createWebMessageEvents({ receive: async row => { throw row.clientMsgID === 'forged' ? new UnverifiedMessageError() : new Error('network') } }, () => true)
  const [forged, later] = await events.messages([message('forged', 1), message('later', 2)])
  assert.equal(forged.encryptedUnavailable, 'unverified')
  assert.equal(later.encryptedUnavailable, true)
})
