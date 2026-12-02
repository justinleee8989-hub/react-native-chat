const assert = require('node:assert/strict')
const test = require('node:test')
const sourceLock = require('../modules/xim-e2ee/web/assets.lock.json')
const { requireE2eeAssetLock } = require('./e2ee-asset-lock.cjs')

test('the reviewed lock is accepted as is', () => {
  const lock = structuredClone(sourceLock)
  assert.equal(requireE2eeAssetLock(lock), lock)
})
test('another schema, protocol or binding version, or an unreviewed worker hash, fails before staging', () => {
  for (const change of [
    lock => { lock.schema = 1 },
    lock => { lock.protocol-- },
    lock => { lock.wasmBindgen = '0.2.129' },
    lock => { lock.livekit.workerSha256 = 'unreviewed' },
    lock => { delete lock.livekit },
  ]) {
    const lock = structuredClone(sourceLock)
    change(lock)
    assert.throws(() => requireE2eeAssetLock(lock))
  }
})
