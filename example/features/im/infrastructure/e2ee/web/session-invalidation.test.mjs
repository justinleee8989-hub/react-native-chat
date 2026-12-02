import assert from 'node:assert/strict'
import test from 'node:test'
import { createSessionInvalidation } from './session-invalidation.ts'

test('account shutdown stops every consumer synchronously even when a UI callback throws', () => {
  let current = true
  let failures = 0
  const trace = []
  const owner = createSessionInvalidation(() => current, () => { failures++ })
  owner.subscribe(() => { trace.push('first'); throw new Error('UI failed') })
  owner.subscribe(() => { trace.push('second') })
  const remove = owner.subscribe(() => assert.fail('released consumer'))
  remove()
  owner.invalidate()
  assert.deepEqual(trace, ['first', 'second'])
  assert.equal(failures, 1)
  owner.invalidate()
  assert.equal(trace.length, 2)
  current = false
  owner.subscribe(() => trace.push('already closed'))
  assert.equal(trace.at(-1), 'already closed')
})
test('a resumed account registers fresh consumers without reviving previous call handles', () => {
  const owner = createSessionInvalidation(() => true, () => assert.fail('callback failure'))
  const trace = []
  owner.subscribe(() => trace.push('old'))
  owner.invalidate()
  owner.subscribe(() => trace.push('new'))
  owner.invalidate()
  assert.deepEqual(trace, ['old', 'new'])
})

test('a failing diagnostic cannot prevent another consumer from releasing capture', () => {
  const stopped = []
  const owner = createSessionInvalidation(() => true, () => { throw new Error('diagnostic failed') })
  owner.subscribe(() => { stopped.push('first'); throw new Error('consumer failed') })
  owner.subscribe(() => stopped.push('second'))
  assert.doesNotThrow(() => owner.invalidate())
  assert.deepEqual(stopped, ['first', 'second'])
})
