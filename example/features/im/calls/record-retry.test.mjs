import assert from 'node:assert/strict'
import test from 'node:test'
import { retryRecord } from './record-retry.ts'

const waits = []
const wait = async ms => { waits.push(ms) }
test('a record that fails for a moment is sent again, the same send each time', async () => {
  waits.length = 0
  let calls = 0
  const result = await retryRecord(async () => { if (++calls < 3) throw new Error('blip'); return 'sent' }, () => true, [1000, 3000], wait)
  assert.equal(result, 'sent')
  assert.equal(calls, 3)
  assert.deepEqual(waits, [1000, 3000])
})
test('gives up after the last wait with the last error', async () => {
  let calls = 0
  await assert.rejects(retryRecord(async () => { throw new Error(`fail ${++calls}`) }, () => true, [1, 1], wait), /fail 3/)
})
test('stops at once when the session changed, before or after a wait', async () => {
  let calls = 0
  await assert.rejects(retryRecord(async () => { calls++; throw new Error('x') }, () => false, [1, 1], wait))
  assert.equal(calls, 1)
  let live = true; calls = 0
  await assert.rejects(retryRecord(async () => { calls++; throw new Error('x') }, () => live, [1, 1], async () => { live = false }))
  assert.equal(calls, 1)
})
