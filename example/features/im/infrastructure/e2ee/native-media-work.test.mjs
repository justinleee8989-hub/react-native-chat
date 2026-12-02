import assert from 'node:assert/strict'
import test from 'node:test'
import { runNativeMediaWork } from './native-media-work.ts'

const deferred = () => {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}
const tick = () => new Promise(resolve => setImmediate(resolve))

test('file work and range work share one native slot until completion, even after cancellation', async () => {
  const gate = deferred()
  const entered = deferred()
  const controller = new AbortController()
  const calls = []
  const first = runNativeMediaWork(async () => { calls.push('file'); entered.resolve(); await gate.promise }, () => true, controller.signal)
  await entered.promise
  controller.abort()
  const second = runNativeMediaWork(async () => { calls.push('range') }, () => true)
  await tick()
  assert.deepEqual(calls, ['file'])
  gate.resolve()
  await Promise.all([first, second])
  assert.deepEqual(calls, ['file', 'range'])
})

test('cancelled waiting ranges never enter native code or release the active file operation', async () => {
  const gate = deferred()
  const entered = deferred()
  const controller = new AbortController()
  const first = runNativeMediaWork(async () => { entered.resolve(); await gate.promise }, () => true)
  await entered.promise
  const cancelled = runNativeMediaWork(async () => assert.fail('cancelled native call'), () => true, controller.signal)
  const rejection = assert.rejects(cancelled, /cancelled/)
  controller.abort()
  await rejection
  let later = false
  const next = runNativeMediaWork(async () => { later = true }, () => true)
  await tick()
  assert.equal(later, false)
  gate.resolve()
  await Promise.all([first, next])
  assert.equal(later, true)
})

test('a queued operation rechecks its account before calling native code', async () => {
  const gate = deferred()
  const entered = deferred()
  let current = true
  const first = runNativeMediaWork(async () => { entered.resolve(); await gate.promise }, () => true)
  await entered.promise
  const old = runNativeMediaWork(async () => assert.fail('old account native call'), () => current)
  const rejection = assert.rejects(old, /no longer active/)
  current = false
  gate.resolve()
  await Promise.all([first, rejection])
  assert.equal(await runNativeMediaWork(async () => 7, () => true), 7)
})

test('a native failure releases admission without replaying an uncertain file operation', async () => {
  let calls = 0
  await assert.rejects(runNativeMediaWork(async () => { calls++; throw new Error('authentication') }, () => true), /authentication/)
  assert.equal(calls, 1)
  assert.equal(await runNativeMediaWork(async () => 9, () => true), 9)
})
