import assert from 'node:assert/strict'
import test from 'node:test'
import { createAccountEncryptionSync, createEncryptionSync, createGroupInventorySync } from './encryption-sync.ts'

const group = { conversationID: 'sg_team', groupID: 'team' }

test('coalesces concurrent hints and preserves a membership change received during sync', async () => {
  let release
  const calls = []
  const client = {
    protectsLocalOutbox: () => true,
    synchronizeProtectedConversation: async (conversation, changed) => {
      calls.push([conversation.conversationID, changed])
      if (calls.length === 1)
        await new Promise(resolve => { release = resolve })
    },
  }
  const { synchronize: sync } = createEncryptionSync(client, () => true, () => group)
  const first = sync('sg_team', false)
  await Promise.resolve()
  const second = sync('sg_team', true)
  assert.equal(first, second)
  release()
  await first
  assert.deepEqual(calls, [['sg_team', false], ['sg_team', true]])
})

test('drops queued work after account switch and never starts unknown conversations', async () => {
  let active = true
  let called = 0
  const client = { protectsLocalOutbox: () => true, synchronizeProtectedConversation: async () => { called++ } }
  const { synchronize: sync } = createEncryptionSync(client, () => active, id => id === group.conversationID ? group : undefined)
  await sync('unknown', true)
  const pending = sync('sg_team', true)
  active = false
  await pending
  assert.equal(called, 0)
})

test('releases a failed sync so a later event can retry', async () => {
  let called = 0
  const client = { protectsLocalOutbox: () => true, synchronizeProtectedConversation: async () => { if (++called === 1) throw new Error('offline') } }
  const { synchronize: sync } = createEncryptionSync(client, () => true, () => group)
  await assert.rejects(sync('sg_team', true), /offline/)
  await sync('sg_team', true)
  assert.equal(called, 2)
})

test('reconciles account conversations serially and continues after one failure', async () => {
  const calls = []
  const errors = []
  let concurrent = 0
  const sync = createAccountEncryptionSync(async (id, changed) => {
    concurrent++
    assert.equal(concurrent, 1)
    assert.equal(changed, true)
    await Promise.resolve()
    concurrent--
    calls.push(id)
    if (id === 'failed') throw new Error('offline group')
  }, () => ['first', 'failed', 'last', 'last'], () => true, error => errors.push(error.message))
  await sync()
  assert.deepEqual(calls, ['first', 'failed', 'last'])
  assert.deepEqual(errors, ['offline group'])
})

test('group inventory coalesces hints without the conversation list and retries hints received during a pass', async () => {
  let release
  let passes = 0
  const inspect = createGroupInventorySync(() => true, async () => {
    if (++passes === 1) await new Promise(resolve => { release = resolve })
  })
  const first = inspect()
  await Promise.resolve()
  assert.equal(inspect(), first)
  assert.equal(inspect(), first)
  release()
  await first
  assert.equal(passes, 2)
})

test('group inventory stops at account change and a failed pass does not suppress the next hint', async () => {
  let current = true
  let passes = 0
  const inspect = createGroupInventorySync(() => current, async () => {
    if (++passes === 1) throw new Error('storage unavailable')
  })
  await assert.rejects(inspect(), /storage unavailable/)
  await inspect()
  const last = inspect()
  current = false
  await last
  assert.equal(passes, 2)
})


test('a failed pass still processes a newer hint and retains the membership barrier', async () => {
  let reject
  const changes = []
  const client = { protectsLocalOutbox: () => true, synchronizeProtectedConversation: async (_, changed) => {
    changes.push(changed)
    if (changes.length === 1)
      await new Promise((_, fail) => { reject = fail })
  } }
  const { synchronize: sync } = createEncryptionSync(client, () => true, () => group)
  const first = sync(group.conversationID, true)
  await Promise.resolve()
  assert.equal(sync(group.conversationID, false), first)
  reject(new Error('first lookup offline'))
  await first
  assert.deepEqual(changes, [true, true])
  await sync(group.conversationID, false)
  assert.deepEqual(changes, [true, true, false])
})

test('a later commit hint cannot downgrade an unresolved membership refresh', async () => {
  const changes = []
  const client = { protectsLocalOutbox: () => true, synchronizeProtectedConversation: async (_, changed) => {
    changes.push(changed)
    if (changes.length === 1)
      throw new Error('directory unavailable')
  } }
  const { synchronize: sync } = createEncryptionSync(client, () => true, () => group)
  await assert.rejects(sync(group.conversationID, true), /directory unavailable/)
  await sync(group.conversationID, false)
  await sync(group.conversationID, false)
  assert.deepEqual(changes, [true, true, false])
})

test('does not retry without a trigger and retains unresolved membership while the catalogue is missing', async () => {
  let known = true
  const changes = []
  const client = { protectsLocalOutbox: () => true, synchronizeProtectedConversation: async (_, changed) => {
    changes.push(changed)
    if (changes.length === 1)
      throw new Error('directory unavailable')
  } }
  const { synchronize: sync } = createEncryptionSync(client, () => true, () => known ? group : undefined)
  await assert.rejects(sync(group.conversationID, true), /directory unavailable/)
  await Promise.resolve()
  assert.deepEqual(changes, [true])
  known = false
  await sync(group.conversationID, false)
  known = true
  await sync(group.conversationID, false)
  assert.deepEqual(changes, [true, true])
})

test('an inventory hint received before a failed inspection is not dropped', async () => {
  let reject
  let passes = 0
  const inspect = createGroupInventorySync(() => true, async () => {
    if (++passes === 1)
      await new Promise((_, fail) => { reject = fail })
  })
  const first = inspect()
  await Promise.resolve()
  assert.equal(inspect(), first)
  reject(new Error('transient inventory failure'))
  await first
  assert.equal(passes, 2)
})

test('a queued replacement inspection does not run after the account changes', async () => {
  let active = true
  let reject
  let passes = 0
  const inspect = createGroupInventorySync(() => active, async () => {
    if (++passes === 1)
      await new Promise((_, fail) => { reject = fail })
  })
  const first = inspect()
  await Promise.resolve()
  inspect()
  active = false
  reject(new Error('old account inspection failed'))
  await assert.rejects(first, /old account inspection failed/)
  assert.equal(passes, 1)
})
