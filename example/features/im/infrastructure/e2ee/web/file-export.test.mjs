import assert from 'node:assert/strict'
import test from 'node:test'
import { exportAuthenticatedFile, exportedFileName } from './file-export.ts'
test('file sink commits only after all authenticated chunks, and owned buffers are wiped', async () => {
  const reads = [], writes = [], buffers = [], events = []
  await exportAuthenticatedFile(65537, async (offset, length) => {
    reads.push([offset, length]); const bytes = new Uint8Array(length).fill(7); buffers.push(bytes); return bytes
  }, { async write(bytes) { writes.push(bytes.slice()) }, async close() { events.push('close') }, async abort() { events.push('abort') } }, () => true)
  assert.deepEqual(reads, [[0, 65536], [65536, 1]])
  assert.deepEqual(events, ['close'])
  assert.equal(writes[1][0], 7)
  assert.ok(buffers.every(bytes => bytes.every(value => value === 0)))
})
test('empty files still authenticate the terminal tag, corruption and account changes abort output', async () => {
  const events = []
  const sink = { async write() { events.push('write') }, async close() { events.push('close') }, async abort() { events.push('abort') } }
  await exportAuthenticatedFile(0, async (offset, length) => { assert.deepEqual([offset, length], [0, 0]); events.push('authenticate'); return new Uint8Array() }, sink, () => true)
  assert.deepEqual(events, ['authenticate', 'close'])
  events.length = 0
  await assert.rejects(exportAuthenticatedFile(0, async () => { throw new Error('bad tag') }, sink, () => true))
  assert.deepEqual(events, ['abort'])
  events.length = 0
  let current = true
  const late = Uint8Array.of(1)
  await assert.rejects(exportAuthenticatedFile(1, async () => { current = false; return late }, sink, () => current))
  assert.equal(late[0], 0)
  assert.deepEqual(events, ['abort'])
  assert.equal(exportedFileName('../secret\\file.txt'), '_secret_file.txt')
})
