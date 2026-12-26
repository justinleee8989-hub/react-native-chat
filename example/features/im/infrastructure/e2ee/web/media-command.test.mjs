import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeWebMediaDescriptor } from './media-command.ts'

const media = url => ({ kind: 'image', url, thumb: url, thumbSize: 40, size: 80, key: 'A'.repeat(43) + '=', noncePrefix: 'A'.repeat(11) + '=', name: 'photo.jpg', mime: 'image/jpeg', width: 10, height: 10, duration: 0 })

test('a plain http object URL is refused unless http is allowed for a local API', () => {
  assert.throws(() => encodeWebMediaDescriptor(media('http://127.0.0.1:10002/object/a'), ['https:']), /requires an HTTPS object URL/)
  assert.ok(encodeWebMediaDescriptor(media('http://127.0.0.1:10002/object/a'), ['https:', 'http:']).byteLength > 0)
  assert.throws(() => encodeWebMediaDescriptor(media('https://im.example.test/object/a'), ['http:']), /requires an HTTP object URL/)
  assert.ok(encodeWebMediaDescriptor(media('https://im.example.test/object/a'), ['https:']).byteLength > 0)
  assert.throws(() => encodeWebMediaDescriptor(media('ftp://127.0.0.1/object/a'), ['https:', 'http:']))
})
