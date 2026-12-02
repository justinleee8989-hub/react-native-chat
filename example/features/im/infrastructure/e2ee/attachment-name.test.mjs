import assert from 'node:assert/strict'
import test from 'node:test'
import { exportedFileName } from './attachment-name.ts'

test('export names retain Unicode and extensions without path controls', () => {
  assert.equal(exportedFileName('会议记录.txt'), '会议记录.txt')
  assert.equal(exportedFileName('../secret\\file.txt'), '_secret_file.txt')
  assert.equal(exportedFileName('...'), 'attachment')
  assert.equal(exportedFileName('  ..  '), 'attachment')
  assert.equal(exportedFileName(' .plaintext-part '), 'plaintext-part')
  assert.equal(exportedFileName('. .plaintext-part'), 'plaintext-part')
  assert.equal(exportedFileName('. . .'), 'attachment')
  assert.equal(exportedFileName('a\u202eb.txt'), 'a_b.txt')
  assert.equal(exportedFileName('a\ud800b.txt'), 'a_b.txt')
})
test('long Unicode export names stay within native byte limits without splitting an emoji', () => {
  const result = exportedFileName('文😀'.repeat(100) + '.txt')
  assert.ok(Buffer.byteLength(result) <= 180)
  assert.ok(result.endsWith('.txt'))
  assert.ok(!/[\ud800-\udfff]/u.test(result))
})
