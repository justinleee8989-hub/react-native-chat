import assert from 'node:assert/strict'
import test from 'node:test'
import { attachmentFileName, exportedFileName, voiceFileName, voiceMimeType } from './attachment-name.ts'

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
test('captures are named photo, video or voice instead of the UUID the device made up', () => {
  assert.equal(attachmentFileName('image', 'FD9705C5-1A2B-4C3D-8E9F-0123456789AB.jpg', 'image/jpeg'), 'photo.jpg')
  assert.equal(attachmentFileName('video', 'fd9705c5-1a2b-4c3d-8e9f-0123456789ab.MOV', 'video/quicktime'), 'video.mov')
  assert.equal(attachmentFileName('audio', 'recording-50976F55-463F-408B-9A1B-0123456789AB.m4a', 'audio/mp4'), 'voice.m4a')
  assert.equal(attachmentFileName('file', 'ImagePicker_0123abcd-0000-4000-8000-000000000000.pdf', 'application/pdf'), 'file.pdf')
  // Android: the camera's UUID .jpeg, and the photo picker's media-store number.
  assert.equal(attachmentFileName('image', '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d.jpeg', 'image/jpeg'), 'photo.jpg')
  assert.equal(attachmentFileName('video', '1000000050.mp4', 'video/mp4'), 'video.mp4')
  assert.equal(attachmentFileName('image', '1000000051.jpg', 'image/jpeg'), 'photo.jpg')
  // A name someone chose stays as it is.
  assert.equal(attachmentFileName('file', '20261205.pdf', 'application/pdf'), '20261205.pdf')
  assert.equal(attachmentFileName('image', 'IMG_20261205_101500.jpeg', 'image/jpeg'), 'IMG_20261205_101500.jpeg')
  assert.equal(attachmentFileName('image', 'IMG_0042.HEIC', 'image/heic'), 'IMG_0042.HEIC')
  assert.equal(attachmentFileName('file', '会议记录.txt', 'text/plain'), '会议记录.txt')
})
