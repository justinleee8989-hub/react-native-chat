import assert from 'node:assert/strict'
import test from 'node:test'
import { installWebDatabaseClose } from './web-database.ts'

test('legacy WASM database close reaches the current SDK bridge, never the window', async () => {
  let windowCloses = 0
  const calls = []
  const host = { close: () => { windowCloses++ } }
  installWebDatabaseClose(host)
  await assert.rejects(host.close(), /bridge is unavailable/)
  host.closeDB = async function (...args) { assert.equal(this, host); calls.push(args); return 'closed' }
  assert.equal(await host.close('owned-database'), 'closed')
  host.closeDB = async () => { throw new Error('storage close failed') }
  await assert.rejects(host.close(), /storage close failed/)
  installWebDatabaseClose(host)
  host.closeDB = async () => 'replaced bridge'
  assert.equal(await host.close(), 'replaced bridge')
  assert.deepEqual(calls, [['owned-database']])
  assert.equal(windowCloses, 0)
})
