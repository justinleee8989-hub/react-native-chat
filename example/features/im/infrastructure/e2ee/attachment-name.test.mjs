import assert from 'node:assert/strict'
import test from 'node:test'
import { exportedFileName, voiceFileName, voiceMimeType } from './attachment-name.ts'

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
test('voice recordings get a playable MIME type from their container', () => {
  assert.equal(voiceMimeType('file:///data/user/0/app/cache/recording-1.m4a'), 'audio/mp4')
  assert.equal(voiceMimeType('file:///tmp/a.MP3?x=1'), 'audio/mpeg')
  assert.equal(voiceMimeType('file:///tmp/a.webm'), 'audio/webm')
  assert.equal(voiceMimeType('file:///tmp/recording'), 'audio/mp4')
})
test('browser voice notes are named by their container', () => {
  assert.equal(voiceFileName('audio/ogg;codecs=opus'), 'voice.ogg')
  assert.equal(voiceFileName('audio/webm'), 'voice.webm')
  assert.equal(voiceFileName('audio/mp4'), 'voice.m4a')
  assert.equal(voiceFileName(''), 'voice')
})
