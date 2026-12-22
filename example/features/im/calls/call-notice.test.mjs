import assert from 'node:assert/strict'
import test from 'node:test'
import { callNotice } from './call-notice.ts'
import { createServerCallController } from './server-controller.ts'

const room = 'imcall-00000000-0000-4000-8000-000000000000'
const flush = () => new Promise(r => setImmediate(r))

test('reads the rtc_call business notice in either shape the SDK hands it in', () => {
  const data = JSON.stringify({ room, status: 'ringing' })
  assert.deepEqual(callNotice({ key: 'rtc_call', data }), { room, status: 'ringing' })
  assert.deepEqual(callNotice(JSON.stringify({ key: 'rtc_call', data: { room, status: 'ended', groupID: 'g1' } })), { room, status: 'ended', groupID: 'g1' })
  assert.equal(callNotice({ key: 'group_read_progress', data }), undefined)
  assert.equal(callNotice({ key: 'rtc_call', data: JSON.stringify({ room: 'other', status: 'ringing' }) }), undefined)
  assert.equal(callNotice({ key: 'rtc_call', data: '{' }), undefined)
})

test('a notice with no call on here lists the user\'s calls, so a call to them rings at once', async () => {
  const requests = []
  const ringing = { room, caller: 'peer', callee: 'me', status: 'ringing', created: 1000, expires: 46000, members: {} }
  const c = createServerCallController({ request: async req => { requests.push(req.action); return [ringing] }, record: async () => {}, now: () => 1000 })
  c.reset('me')
  c.notified({ room, status: 'ringing' }); await flush()
  assert.deepEqual(requests, ['list'])
  assert.equal(c.snapshot().active.phase, 'incoming')
})

test('a notice about the call on here checks it at once: the caller connects when it is answered', async () => {
  let data = { room, caller: 'me', callee: 'peer', status: 'ringing', created: 1000, expires: 46000, members: {} }
  const requests = []
  const c = createServerCallController({ request: async req => { requests.push(req.action); return [data] }, record: async () => {}, now: () => 1000 })
  c.reset('me'); await c.start('peer', 'Peer', 'id')
  data = { ...data, status: 'accepted', members: { me: { lease: 50000 }, peer: { lease: 50000 } } }
  c.notified({ room, status: 'accepted' }); await flush()
  assert.deepEqual(requests, ['create', 'get'])
  assert.equal(c.snapshot().active.phase, 'connected')
  // A notice about some other call leaves this one alone.
  c.notified({ room: 'imcall-11111111-1111-4111-8111-111111111111', status: 'ringing' }); await flush()
  assert.deepEqual(requests, ['create', 'get'])
})

test('ringing here and answered on another of this user\'s devices: this one stops ringing and does not join', async () => {
  let data = { room, caller: 'peer', callee: 'me', status: 'ringing', created: 1000, expires: 46000, members: {} }
  const c = createServerCallController({ request: async () => [data], record: async () => {}, now: () => 1000 })
  c.reset('me'); await c.poll()
  assert.equal(c.snapshot().active.phase, 'incoming')
  data = { ...data, status: 'accepted', members: { peer: { lease: 50000 }, me: { lease: 50000 } } }
  c.notified({ room, status: 'accepted' }); await flush()
  assert.equal(c.snapshot().active, undefined)
  assert.equal(c.snapshot().notice, '')
  // Nor does a later list take it up.
  await c.poll()
  assert.equal(c.snapshot().active, undefined)
})

test('a group call\'s notice tells those watching its room, without listing calls', async () => {
  const requests = []
  const c = createServerCallController({ request: async req => { requests.push(req.action); return [] }, record: async () => {}, now: () => 1000 })
  c.reset('me')
  let told = 0
  const stop = c.watchRoom(room, () => told++)
  c.notified({ room, status: 'ended', groupID: 'g1' }); await flush()
  assert.equal(told, 1)
  assert.deepEqual(requests, [])
  stop()
  c.notified({ room, status: 'ended', groupID: 'g1' }); await flush()
  assert.equal(told, 1)
})

test('a notice while a list is under way asks again at the next tick', async () => {
  let clock = 1_000_000; let release; let lists = 0
  const c = createServerCallController({ request: () => { lists++; return new Promise(resolve => { release = resolve }) }, record: async () => {}, now: () => clock })
  c.reset('me')
  const first = c.poll()
  c.notified({ room, status: 'ringing' })
  release([]); await first
  assert.equal(lists, 1)
  clock += 1000; c.tick(); await flush()
  assert.equal(lists, 2)
})
