import assert from 'node:assert/strict'
import test from 'node:test'
import { encryptedAttachment } from './message-content.ts'

const media = (mime) => ({
  url: 'https://o.test/a', key: 'A'.repeat(43) + '=', noncePrefix: 'A'.repeat(11) + '=',
  name: 'voice', mime, size: 10, width: 0, height: 0, duration: 3,
})

test('voice notes sent without an audio MIME type still open in the player', () => {
  assert.equal(encryptedAttachment({ v: 1, type: 'voice', media: media('application/octet-stream') }).media.mime, 'audio/mp4')
  assert.equal(encryptedAttachment({ v: 1, type: 'voice', media: media('audio/ogg') }).media.mime, 'audio/ogg')
  assert.equal(encryptedAttachment({ v: 1, type: 'file', media: media('application/octet-stream') }).media.mime, 'application/octet-stream')
})
