import assert from 'node:assert/strict'
import test from 'node:test'
import { createEncryptionSync } from './encryption-sync.ts'

function fixture () {
  const known = new Map()
  const calls = []
  const errors = []
  const state = { current: true, protected: true, failure: undefined, onSync: async () => {} }
  const client = {
    protectsLocalOutbox: () => state.protected,
    async synchronizeProtectedConversation (conversation, changed) {
      calls.push([conversation.conversationID, changed])
      await state.onSync(conversation.conversationID)
      if (state.failure) throw state.failure
    },
  }
  const sync = createEncryptionSync(client, () => state.current, id => known.get(id))
  return { known, calls, errors, state, sync, resume: () => sync.resume(error => errors.push(error)),
    add: (id = 'sg_team') => known.set(id, { conversationID: id, groupID: id.slice(3) }) }
}

test('a membership hint before the catalogue resumes once with the stronger barrier when the chat appears', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_team', true)
  await f.sync.synchronize('sg_team', true)
  await f.resume()
  assert.deepEqual(f.calls, [])
  f.add()
  await f.resume()
  await f.resume()
  assert.deepEqual(f.calls, [['sg_team', true]])
  assert.deepEqual(f.errors, [])
})

test('ordinary commit hints alone do not schedule group creation when a chat later appears', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_team', false)
  f.add()
  await f.resume()
  assert.deepEqual(f.calls, [])
})

test('a listed ordinary conversation discards the deferred encryption requirement', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_team', true)
  f.add()
  f.state.protected = false
  await f.resume()
  f.state.protected = true
  await f.resume()
  assert.deepEqual(f.calls, [])
  await f.sync.synchronize('sg_team', false)
  assert.deepEqual(f.calls, [['sg_team', false]])
})

test('a failed resumed lookup is reported once and a later explicit hint retains membership strength', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_team', true)
  f.add()
  const failure = new Error('directory unavailable')
  f.state.failure = failure
  await f.resume()
  await f.resume()
  assert.deepEqual(f.calls, [['sg_team', true]])
  assert.deepEqual(f.errors, [failure])
  f.state.failure = undefined
  await f.sync.synchronize('sg_team', false)
  assert.deepEqual(f.calls, [['sg_team', true], ['sg_team', true]])
})

test('one failed deferred chat does not block another chat that becomes available', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_first', true)
  await f.sync.synchronize('sg_second', true)
  f.add('sg_first')
  f.add('sg_second')
  f.state.onSync = async id => { if (id === 'sg_first') throw new Error('first unavailable') }
  await f.resume()
  assert.deepEqual(f.calls, [['sg_first', true], ['sg_second', true]])
  assert.equal(f.errors.length, 1)
})

test('catalogue changes during a resumed pass do not duplicate or overlap group work', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_first', true)
  await f.sync.synchronize('sg_second', true)
  f.add('sg_first')
  let release
  let started
  let active = 0
  const entered = new Promise(resolve => { started = resolve })
  f.state.onSync = async id => {
    active++
    assert.equal(active, 1)
    if (id === 'sg_first') await new Promise(resolve => { release = resolve; started() })
    active--
  }
  const first = f.resume()
  await entered
  f.add('sg_second')
  assert.equal(f.resume(), first)
  release()
  await first
  assert.deepEqual(f.calls, [['sg_first', true], ['sg_second', true]])
})

test('queued catalogue resumption does not enter a replaced account', async () => {
  const f = fixture()
  await f.sync.synchronize('sg_team', true)
  f.add()
  const pending = f.resume()
  f.state.current = false
  await pending
  assert.deepEqual(f.calls, [])
  assert.deepEqual(f.errors, [])
})
