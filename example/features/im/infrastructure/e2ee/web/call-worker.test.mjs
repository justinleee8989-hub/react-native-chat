import assert from 'node:assert/strict'
import test from 'node:test'
import { callKeyProof, missingRemoteKey, observeCallWorker } from './call-worker.ts'
class Worker extends EventTarget {
  emit(value) { this.dispatchEvent(new MessageEvent('message', { data: value })) }
}
test('key acknowledgement matches installed material, not just a reused epoch index', async () => {
  const worker = new Worker()
  const observer = observeCallWorker(worker, () => assert.fail('unexpected failure'), () => assert.fail('unexpected missing key'))
  let ready = false
  const waiting = observer.key(1, '09'.repeat(32)).then(() => { ready = true })
  const old = new Uint8Array(32).fill(8)
  worker.emit({ kind: 'ximKeyInstalled', data: { index: 1, proof: old.buffer } })
  await Promise.resolve()
  assert.equal(ready, false)
  assert.ok(old.every(byte => byte === 0))
  const current = new Uint8Array(32).fill(9)
  worker.emit({ kind: 'ximKeyInstalled', data: { index: 1, proof: current.buffer } })
  await waiting
  assert.equal(ready, true)
  assert.ok(current.every(byte => byte === 0))
  observer.close()
})
test('frame acknowledgement and encryption enable are independent requirements', async () => {
  const worker = new Worker()
  const observer = observeCallWorker(worker, () => assert.fail('unexpected failure'), () => assert.fail('unexpected missing key'))
  let enabled = false
  const pending = observer.enabled().then(() => { enabled = true })
  worker.emit({ kind: 'ximFrameReady', data: { trackId: 'track' } })
  await observer.frame('track')
  assert.equal(enabled, false)
  worker.emit({ kind: 'enable', data: { local: true, enabled: true } })
  await pending
  observer.forgetFrame('track')
  const removed = observer.frame('track')
  observer.close()
  await assert.rejects(removed, /unavailable/)
})
test('worker errors and encryption-disable acknowledgement fail all pending barriers', async () => {
  const worker = new Worker()
  let failures = 0
  const observer = observeCallWorker(worker, () => { failures++ }, () => assert.fail('unexpected missing key'))
  const pending = observer.key(2, 'aa'.repeat(32))
  worker.emit({ kind: 'enable', data: { local: true, enabled: false } })
  await assert.rejects(pending, /unavailable/)
  assert.equal(failures, 1)
  await assert.rejects(observer.frame('new'), /unavailable/)
})
test('key confirmation is an HKDF proof over opaque material and differs across keys', async () => {
  const first = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(7), 'HKDF', false, ['deriveBits', 'deriveKey'])
  const second = await crypto.subtle.importKey('raw', new Uint8Array(32).fill(8), 'HKDF', false, ['deriveBits', 'deriveKey'])
  assert.equal(first.extractable, false)
  assert.equal((await callKeyProof(first)).length, 64)
  assert.equal(await callKeyProof(first), await callKeyProof(first))
  assert.notEqual(await callKeyProof(first), await callKeyProof(second))
})
test('only a remote frame naming an uninstalled key slot counts as a transient missing key', () => {
  assert.equal(missingRemoteKey(new Error('MissingKey: missing key at index 4 for participant phone')), 4)
  assert.equal(missingRemoteKey(new Error('MissingKey: missing key at index 15 for participant phone')), 15)
  // Out-of-range trailers come from malformed frames, not from an epoch race.
  assert.equal(missingRemoteKey(new Error('MissingKey: missing key at index 47 for participant phone')), undefined)
  assert.equal(missingRemoteKey(new Error('MissingKey: encryption key missing for encoding')), undefined)
  assert.equal(missingRemoteKey(new Error('InternalError: missing key at index 4 for participant phone')), undefined)
  assert.equal(missingRemoteKey('MissingKey: missing key at index 4 for participant phone'), undefined)
  assert.equal(missingRemoteKey(undefined), undefined)
})
test('a transient missing key is reported without failing the worker barriers', async () => {
  const worker = new Worker()
  let failures = 0
  const missing = []
  const observer = observeCallWorker(worker, () => { failures++ }, index => missing.push(index))
  worker.emit({ kind: 'error', data: { error: new Error('MissingKey: missing key at index 4 for participant phone'), participantIdentity: 'phone' } })
  assert.deepEqual(missing, [4])
  assert.equal(failures, 0)
  const pending = observer.enabled()
  worker.emit({ kind: 'error', data: { error: new Error('MissingKey: missing key at index 71 for participant phone') } })
  assert.equal(failures, 1)
  await assert.rejects(pending, /unavailable/)
})
