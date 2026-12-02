import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectCatchUp } from './connect-catch-up.ts'

test('pulls once some time after a connect, and a newer connect restarts the wait', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let pulls = 0
  const catchUp = createConnectCatchUp(() => pulls++, 2500)
  catchUp.connected()
  t.mock.timers.tick(2000)
  catchUp.connected()
  t.mock.timers.tick(2000)
  assert.equal(pulls, 0)
  t.mock.timers.tick(500)
  assert.equal(pulls, 1)
  t.mock.timers.tick(10000)
  assert.equal(pulls, 1)
})

test('a lost connection cancels the pending pull', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let pulls = 0
  const catchUp = createConnectCatchUp(() => pulls++, 2500)
  catchUp.connected()
  catchUp.cancel()
  t.mock.timers.tick(5000)
  assert.equal(pulls, 0)
})
