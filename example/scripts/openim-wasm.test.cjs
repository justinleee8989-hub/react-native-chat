const assert = require('node:assert/strict')
const { test } = require('node:test')
const { readPatchedOpenIMWasm } = require('./openim-wasm.cjs')

test('the Web app ships the patched OpenIM SDK pinned by the lock', () => {
  const { wasm, exec, lock } = readPatchedOpenIMWasm()
  assert.match(lock.repository, /\/openim-sdk-core$/)
  assert.match(lock.commit, /^[a-f0-9]{40}$/)
  assert.deepEqual([...wasm.subarray(0, 4)], [0, 0x61, 0x73, 0x6d])
  assert.ok(exec.includes('globalThis.Go'))
})
