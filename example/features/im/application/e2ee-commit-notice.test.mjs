import assert from 'node:assert/strict'
import test from 'node:test'
import { e2eeDevicesChanged, e2eeGroupKeyConversation, e2eeRosterConversation } from './e2ee-commit-notice.ts'

test('accepts device roster hints only for the signed in account', () => {
  const notice = { key: 'xim.e2ee.devices', data: JSON.stringify({ userID: 'self' }) }
  assert.equal(e2eeDevicesChanged(JSON.stringify(notice), 'self'), true)
  assert.equal(e2eeDevicesChanged(notice, 'other'), false)
  assert.equal(e2eeDevicesChanged(notice, undefined), false)
  assert.equal(e2eeDevicesChanged({ key: 'xim.e2ee.devices', data: '{bad' }, 'self'), false)
})


test('roster notices are only a valid conversation hint, never replacement authority', () => {
  const payload = { conversationID: 'sg_team', devices: ['untrusted'], epoch: 100 }
  assert.equal(e2eeRosterConversation({ key: 'xim.e2ee.roster', data: payload }), 'sg_team')
  assert.equal(e2eeRosterConversation(JSON.stringify({ key: 'xim.e2ee.roster', data: JSON.stringify({ conversationID: 'si_alice_bob' }) })), 'si_alice_bob')
  for (const conversationID of ['', 'team', 'sg_team#2', 'sg_team:device', ' sg_team', `sg_${'x'.repeat(126)}`])
    assert.equal(e2eeRosterConversation({ key: 'xim.e2ee.roster', data: { conversationID } }), undefined)
  assert.equal(e2eeRosterConversation({ key: 'xim.e2ee.devices', data: payload }), undefined)
  assert.equal(e2eeRosterConversation({ key: 'xim.e2ee.roster', data: '{bad' }), undefined)
})

