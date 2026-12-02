import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { deviceIDFrom, encodeHex } from './binary.ts'

test('hex-encodes buffers, views and byte arrays alike', () => {
  const bytes = [0, 1, 15, 16, 171, 255]
  assert.equal(encodeHex(bytes), '00010f10abff')
  assert.equal(encodeHex(Uint8Array.from(bytes)), '00010f10abff')
  assert.equal(encodeHex(Uint8Array.from(bytes).buffer), '00010f10abff')
})

test('a buffer from another realm or a shared one is not hashed as an empty string', () => {
  const foreign = runInNewContext('Uint8Array.from([222, 173, 190, 239]).buffer')
  assert.equal(foreign instanceof ArrayBuffer, false)
  assert.equal(encodeHex(foreign), 'deadbeef')
  const shared = new SharedArrayBuffer(2)
  new Uint8Array(shared).set([1, 2])
  assert.equal(encodeHex(shared), '0102')
})

test('device IDs keep the xd_ and 32 hex character format', () => {
  assert.match(deviceIDFrom(new Uint8Array(16).fill(255)), /^xd_f{32}$/)
})
