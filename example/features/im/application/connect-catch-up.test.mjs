import assert from 'node:assert/strict'
import test from 'node:test'
import { createConnectCatchUp, createSyncRetry } from './connect-catch-up.ts'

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

test('pulls again after a failed sync, waiting longer each time, until a sync finishes', async () => {
  let pulls = 0
  const retry = createSyncRetry(() => pulls++, [5, 10])
  retry.failed()
  retry.failed()
  await new Promise(resolve => setTimeout(resolve, 8))
  assert.equal(pulls, 1, 'one pull per wait')
  retry.failed()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(pulls, 2)
  retry.failed()
  await new Promise(resolve => setTimeout(resolve, 15))
  assert.equal(pulls, 2, 'gives up after its waits')
  retry.finished()
  retry.failed()
  await new Promise(resolve => setTimeout(resolve, 8))
  assert.equal(pulls, 3, 'a finished sync starts the waits over')
})

test('a lost connection drops the pending pull: its reconnect syncs', async () => {
  let pulls = 0
  const retry = createSyncRetry(() => pulls++, [5])
  retry.failed()
  retry.cancel()
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(pulls, 0)
})
