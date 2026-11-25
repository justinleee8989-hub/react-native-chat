import test from 'node:test'
import assert from 'node:assert/strict'
import { accountProfileUpdate, admits, audiences, readAccountProfile, readPublicProfile } from './account-profile.ts'
import { forwardOrigin, withForwardOrigin } from './forward-origin.ts'
import { formatGroupInvitation, parseGroupInvitation } from './group-invitation.ts'
import { isSavedConversation } from './saved-messages.ts'

test('an account from before the settings reads with each default', () => {
  const account = readAccountProfile({ userID: 'u', allowAddFriend: 1 })
  assert.equal(account.birthVisibility, audiences.friends)
  assert.equal(account.allowCall, audiences.friends)
  assert.equal(account.allowGroupInvite, audiences.everyone)
  assert.equal(account.allowAddFriend, true)
  assert.equal(account.bio, '')
  assert.equal(account.birth, 0)
  assert.equal(readAccountProfile({ userID: 'u', allowAddFriend: -1, gender: 9, birth: -5, allowCall: 7 }).allowAddFriend, false)
  assert.equal(readAccountProfile({ userID: 'u', gender: 9 }).gender, 0)
  assert.equal(readPublicProfile({ userID: 'u', birth: 'x', allowGroupInvite: 3 }).allowGroupInvite, audiences.nobody)
})

test('an update sends only what changed, as plain values', () => {
  assert.deepEqual(accountProfileUpdate('u', { bio: '  hi  ', allowAddFriend: false }), { userID: 'u', bio: 'hi', allowAddFriend: -1 })
  assert.deepEqual(accountProfileUpdate('u', { birth: 0, allowCall: audiences.nobody }), { userID: 'u', birth: 0, allowCall: 3 })
  assert.deepEqual(accountProfileUpdate('u', {}), { userID: 'u' })
})

test('audiences let in whom they name', () => {
  assert.equal(admits(audiences.everyone, false), true)
  assert.equal(admits(audiences.friends, true), true)
  assert.equal(admits(audiences.friends, false), false)
  assert.equal(admits(audiences.nobody, true), false)
})

test('a group invitation round-trips and ordinary text is not one', () => {
  assert.deepEqual(parseGroupInvitation(formatGroupInvitation({ groupID: 'g1', name: '周末' })), { groupID: 'g1', name: '周末' })
  assert.equal(parseGroupInvitation('hello'), undefined)
  assert.equal(parseGroupInvitation(formatGroupInvitation({ groupID: '', name: 'x' })), undefined)
})

test('a saved copy names its origin and keeps other extensions', () => {
  const ex = withForwardOrigin(JSON.stringify({ imRichReplyV1: { a: 1 } }), { userID: 'b', name: 'Bob' })
  assert.deepEqual(JSON.parse(ex).imRichReplyV1, { a: 1 })
  assert.equal(forwardOrigin({ ex }), 'Bob')
  assert.equal(JSON.parse(withForwardOrigin('not json', { userID: 'b', name: 'Bob' })).originalEx, 'not json')
  assert.equal(forwardOrigin({ ex: 'broken' }), undefined)
  assert.equal(forwardOrigin(undefined), undefined)
})

test('收藏夹 is only the one-to-one chat with oneself', () => {
  assert.equal(isSavedConversation({ userID: 'me' }, 'me'), true)
  assert.equal(isSavedConversation({ userID: 'bob' }, 'me'), false)
  assert.equal(isSavedConversation({ userID: 'me', groupID: 'g' }, 'me'), false)
  assert.equal(isSavedConversation({ userID: 'me' }, undefined), false)
})
