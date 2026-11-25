import test from 'node:test'
import assert from 'node:assert/strict'
import { conversationAutoDelete, formatAutoDeleteNotice, nothingSaidYet, parseAutoDeleteNotice, unexpiredMessages } from './auto-delete.ts'
import { accountsFull, maxAccounts, readSavedAccounts, withAccount, withoutAccount } from './saved-accounts.ts'

test('an auto-delete notice reads back, and ordinary text is not one', () => {
  assert.deepEqual(parseAutoDeleteNotice(formatAutoDeleteNotice(86400)), { seconds: 86400 })
  assert.deepEqual(parseAutoDeleteNotice(formatAutoDeleteNotice(0)), { seconds: 0 })
  assert.equal(parseAutoDeleteNotice('hello'), undefined)
  assert.equal(parseAutoDeleteNotice('[XIM 自动删除] {"seconds":-1}'), undefined)
  assert.equal(parseAutoDeleteNotice('[XIM 自动删除] not json'), undefined)
})

test('a conversation\'s auto-delete time counts only while it is on', () => {
  assert.equal(conversationAutoDelete({ isMsgDestruct: true, msgDestructTime: 604800 }), 604800)
  assert.equal(conversationAutoDelete({ isMsgDestruct: false, msgDestructTime: 604800 }), 0)
  assert.equal(conversationAutoDelete(undefined), 0)
})

test('messages past the auto-delete time are hidden; unsent ones stay', () => {
  const now = 10 * 86400000
  const old = { clientMsgID: 'old', sendTime: now - 2 * 86400000 }
  const fresh = { clientMsgID: 'fresh', sendTime: now - 3600000 }
  const unsent = { clientMsgID: 'unsent', sendTime: 0 }
  const all = [fresh, old, unsent]
  assert.deepEqual(unexpiredMessages(all, 86400, now).map(m => m.clientMsgID), ['fresh', 'unsent'])
  assert.equal(unexpiredMessages(all, 0, now), all)
  assert.equal(unexpiredMessages([fresh], 86400, now).length, 1)
})

test('a chat holding only notices (已添加为好友) is still new; one with a message is not', () => {
  const friendAdded = { contentType: 1201 }
  const text = { contentType: 101 }
  assert.equal(nothingSaidYet(undefined, []), true)
  assert.equal(nothingSaidYet(JSON.stringify(friendAdded), [friendAdded]), true)
  assert.equal(nothingSaidYet(JSON.stringify(text), []), false)
  assert.equal(nothingSaidYet(JSON.stringify(friendAdded), [friendAdded, text]), false)
  assert.equal(nothingSaidYet('not json', []), false)
})

test('saved accounts keep their order, update in place and stop at the limit', () => {
  const a = { session: { userID: 'a', imToken: 't' }, account: 'a@x' }
  const b = { session: { userID: 'b', imToken: 't' }, account: 'b@x' }
  const c = { session: { userID: 'c', imToken: 't' }, account: 'c@x' }
  let list = withAccount(withAccount(withAccount([], a), b), c)
  assert.deepEqual(list.map(item => item.session.userID), ['a', 'b', 'c'])
  list = withAccount(list, { ...b, name: 'Bob' })
  assert.deepEqual(list.map(item => item.name), [undefined, 'Bob', undefined])
  assert.equal(list.length, maxAccounts)
  assert.equal(accountsFull(list, 'd'), true)
  assert.equal(accountsFull(list, 'b'), false)
  assert.deepEqual(withoutAccount(list, 'a').map(item => item.session.userID), ['b', 'c'])
})

test('a damaged saved list reads as what can be used of it', () => {
  assert.deepEqual(readSavedAccounts(null), [])
  assert.deepEqual(readSavedAccounts('{'), [])
  assert.deepEqual(readSavedAccounts(JSON.stringify([{ session: { userID: 'a', imToken: 't' }, account: 'a@x', name: 1 }, { session: {}, account: 'x' }])),
    [{ session: { userID: 'a', imToken: 't' }, account: 'a@x' }])
})
