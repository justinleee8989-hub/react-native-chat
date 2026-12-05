import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeMessages } from '../domain/model.ts'
import { createUnavailableRetry } from './unavailable-retry.ts'

const sealed = (id, extra = {}) => ({ clientMsgID: id, groupID: 'team', contentType: 110, customElem: { data: 'sealed' }, sendTime: 1, ...extra })
const runtimeWith = messages => {
  const runtime = {
    state: { session: { userID: 'me' }, messages: { sg_team: messages } },
    addMessages (id, incoming) {
      runtime.state = { ...runtime.state, messages: { ...runtime.state.messages, [id]: mergeMessages(runtime.state.messages[id] || [], incoming) } }
    },
  }
  return runtime
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0))

test('opens again a message that could not be opened, once the key can be fetched', async () => {
  const runtime = runtimeWith([sealed('a', { encryptedUnavailable: true }), { clientMsgID: 'b', groupID: 'team', contentType: 101, sendTime: 2 }])
  let fail = true
  const asked = []
  const client = {
    async reopenProtected (rows, id) {
      asked.push([id, rows.map(row => [row.clientMsgID, row.encryptedUnavailable])])
      return rows.map(row => fail ? { ...row, encryptedUnavailable: true } : { ...row, contentType: 101, textElem: { content: 'hi' } })
    },
  }
  let opened = 0
  const retry = createUnavailableRetry(client, runtime, () => true, () => opened++, [5, 40, 40])
  retry.received([sealed('a', { encryptedUnavailable: true })])
  await new Promise(resolve => setTimeout(resolve, 10))
  // The first try still fails: it stays unavailable, and is tried again.
  assert.ok(asked.length >= 1)
  assert.deepEqual(asked[0], ['sg_team', [['a', undefined]]])
  fail = false
  await new Promise(resolve => setTimeout(resolve, 60))
  const message = runtime.state.messages.sg_team.find(item => item.clientMsgID === 'a')
  assert.equal(message.encryptedUnavailable, undefined)
  assert.equal(message.textElem.content, 'hi')
  assert.equal(opened, 1)
  const count = asked.length
  await new Promise(resolve => setTimeout(resolve, 60))
  assert.equal(asked.length, count, 'nothing left to try')
})

test('gives up after its waits, and tries again when the key is fetched', async () => {
  const runtime = runtimeWith([sealed('a', { encryptedUnavailable: true })])
  let fail = true
  let calls = 0
  const client = {
    async reopenProtected (rows) {
      calls++
      if (fail)
        throw new Error('network')
      return rows.map(row => ({ ...row, contentType: 101, textElem: { content: 'ok' } }))
    },
  }
  const retry = createUnavailableRetry(client, runtime, () => true, undefined, [1, 1])
  retry.received(runtime.state.messages.sg_team)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(calls, 2)
  fail = false
  await retry.now('sg_team')
  assert.equal(calls, 3)
  assert.equal(runtime.state.messages.sg_team[0].encryptedUnavailable, undefined)
})

test('leaves alone what changed meanwhile, and does nothing after the account changed', async () => {
  const runtime = runtimeWith([sealed('a', { encryptedUnavailable: true })])
  let active = true
  const client = {
    async reopenProtected (rows) {
      // A revoke lands while the message is being opened.
      runtime.addMessages('sg_team', [{ clientMsgID: 'a', contentType: 2101, encryptedUnavailable: undefined }])
      return rows.map(row => ({ ...row, contentType: 101 }))
    },
  }
  const retry = createUnavailableRetry(client, runtime, () => active, undefined, [1])
  await retry.now('sg_team')
  assert.equal(runtime.state.messages.sg_team[0].contentType, 2101)

  const later = runtimeWith([sealed('b', { encryptedUnavailable: true })])
  let called = false
  const other = createUnavailableRetry({ async reopenProtected (rows) { called = true; return rows } }, later, () => active, undefined, [1])
  active = false
  other.received(later.state.messages.sg_team)
  await other.now('sg_team')
  await tick()
  assert.equal(called, false)
})

test('a dispose stops the waits', async () => {
  const runtime = runtimeWith([sealed('a', { encryptedUnavailable: true })])
  let calls = 0
  const retry = createUnavailableRetry({ async reopenProtected (rows) { calls++; return rows } }, runtime, () => true, undefined, [5])
  retry.received(runtime.state.messages.sg_team)
  retry.dispose()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(calls, 0)
})

test('finds a direct chat from its two users, before the message is in a loaded chat', async () => {
  const runtime = runtimeWith([])
  const asked = []
  const retry = createUnavailableRetry({ async reopenProtected (rows, id) { asked.push(id); return rows } }, runtime, () => true, undefined, [1])
  const direct = { clientMsgID: 'd', sendID: 'peer', recvID: 'me', contentType: 110, customElem: { data: 'sealed' }, sendTime: 1, encryptedUnavailable: true }
  retry.received([direct])
  // Routed into its chat after it was seen.
  runtime.addMessages('si_me_peer', [direct])
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.deepEqual(asked, ['si_me_peer'])
})

test('a key sync tries at once without starting the waits over', async () => {
  const runtime = runtimeWith([sealed('a', { encryptedUnavailable: true })])
  let calls = 0
  const retry = createUnavailableRetry({ async reopenProtected () { calls++; throw new Error('network') } }, runtime, () => true, undefined, [1, 1])
  retry.received(runtime.state.messages.sg_team)
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(calls, 2)
  await retry.now('sg_team')
  await new Promise(resolve => setTimeout(resolve, 20))
  assert.equal(calls, 3, 'no new waits after the sync')
})

test('one that failed its signature or decryption check is not tried again', async () => {
  const runtime = runtimeWith([sealed('a', { encryptedUnavailable: 'unverified' })])
  let calls = 0
  const retry = createUnavailableRetry({ async reopenProtected (rows) { calls++; return rows } }, runtime, () => true, undefined, [1])
  retry.received(runtime.state.messages.sg_team)
  await retry.now('sg_team')
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(calls, 0)
})
