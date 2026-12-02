import assert from 'node:assert/strict'
import test from 'node:test'
import { createProductOwner } from './owner.ts'

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done }); return { promise, resolve } }
const auth = (id = 'alice', token = 'token') => ({ session: { userID: id, chatToken: token, imToken: token }, baseURL: 'https://chat.test', current: () => true })
function fixture () {
  const opened = []
  const owner = createProductOwner(input => {
    const item = { auth: input, failed: false, closes: 0, wait: undefined, async close () { this.closes++; await this.wait; if (this.failed) throw new Error('close failed') } }
    opened.push(item)
    return item
  })
  return { owner, opened }
}
test('settings and chat share one owner until logout or token change', async () => {
  const f = fixture()
  const [a, b] = await Promise.all([f.owner.acquire(auth()), f.owner.acquire(auth())])
  assert.equal(a, b)
  assert.equal(f.opened.length, 1)
  const next = await f.owner.acquire(auth('alice', 'new-token'))
  assert.notEqual(a, next)
  assert.equal(a.auth.current(), false)
  assert.equal(a.closes, 1)
})
test('account invalidates synchronously; new device waits for successful old cleanup', async () => {
  const f = fixture()
  const a = await f.owner.acquire(auth())
  const gate = deferred()
  a.wait = gate.promise
  const next = f.owner.acquire(auth('bob'))
  assert.equal(a.auth.current(), false)
  await Promise.resolve()
  assert.equal(f.opened.length, 1)
  gate.resolve()
  assert.equal((await next).auth.session.userID, 'bob')
})
test('failed cleanup retains the handle and blocks replacement until explicit retry', async () => {
  const f = fixture()
  const a = await f.owner.acquire(auth())
  a.failed = true
  await assert.rejects(f.owner.acquire(auth('bob')), /close failed/)
  assert.equal(f.opened.length, 1)
  a.failed = false
  await f.owner.acquire(auth('bob'))
  assert.equal(a.closes, 2)
  assert.equal(f.opened.length, 2)
})
test('logout cancels queued acquisitions and a stale login cannot resurrect a worker', async () => {
  const f = fixture()
  const pending = f.owner.acquire(auth())
  const closed = f.owner.close()
  await assert.rejects(pending, /account changed/)
  await closed
  assert.equal(f.opened.length, 0)
})
test('only the latest account gets created when selections race', async () => {
  const f = fixture()
  const old = f.owner.acquire(auth())
  const next = f.owner.acquire(auth('bob'))
  await assert.rejects(old, /account changed/)
  assert.equal((await next).auth.session.userID, 'bob')
  assert.equal(f.opened.length, 1)
})
