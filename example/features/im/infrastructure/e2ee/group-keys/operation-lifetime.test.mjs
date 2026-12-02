import assert from 'node:assert/strict'
import test from 'node:test'
import { createOperationLifetime } from './operation-lifetime.ts'

test('logout waits for started work, cancels queued work and refuses new writes', async () => {
  const lifetime = createOperationLifetime()
  let release
  const first = lifetime.run(() => new Promise(resolve => { release = resolve }))
  await Promise.resolve()
  let called = false
  const queued = lifetime.run(async () => { called = true })
  const rejected = assert.rejects(queued, /closing/)
  let drained = false
  const close = lifetime.close().then(() => { drained = true })
  await assert.rejects(lifetime.run(async () => {}), /closing/)
  assert.equal(drained, false)
  release()
  await Promise.all([first, rejected, close])
  assert.equal(called, false)
  assert.equal(drained, true)
})

test('failed work still settles the barrier and leaves its error observable', async () => {
  const lifetime = createOperationLifetime()
  let reject
  const work = lifetime.run(() => new Promise((_, fail) => { reject = fail }))
  const failed = assert.rejects(work, /network/)
  await Promise.resolve()
  const close = lifetime.close()
  reject(new Error('network'))
  await Promise.all([failed, close])
  await lifetime.close()
})
