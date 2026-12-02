import assert from 'node:assert/strict'
import test from 'node:test'
import { bindAccountTransport } from './account-context.ts'
import { bindAccountTransport as webBind } from './web/account-context.ts'

function fixture () {
  return { session: { userID: 'self', imToken: 'im-fixture', chatToken: 'chat-fixture' }, baseURL: 'https://chat.test', current: () => true }
}

test('native and web share the same immutable account transport snapshot', () => {
  assert.equal(webBind, bindAccountTransport)
  const original = fixture()
  const bound = bindAccountTransport(original)
  assert.notEqual(bound.session, original.session)
  assert.deepEqual(bound.session, original.session)
  assert.equal(bound.current(), true)
})

test('changing account, tokens or server invalidates a bound transport without changing its captured credentials', () => {
  for (const key of ['userID', 'imToken', 'chatToken', 'baseURL']) {
    const original = fixture()
    const bound = bindAccountTransport(original)
    if (key === 'baseURL') original.baseURL = 'https://other.test'
    else original.session[key] = 'replacement-fixture'
    assert.equal(bound.current(), false, key)
    assert.deepEqual(bound.session, fixture().session)
    assert.equal(bound.baseURL, fixture().baseURL)
  }
})

test('owner invalidation also invalidates snapshots that were bound again by nested operations', () => {
  let current = true
  const original = { ...fixture(), current: () => current }
  const bound = bindAccountTransport(bindAccountTransport(original))
  current = false
  assert.equal(bound.current(), false)
})
