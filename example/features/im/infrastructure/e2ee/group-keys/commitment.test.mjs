import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import test from 'node:test'
import { commitsTo, groupKeyCommitment } from './commitment.ts'

const sha256 = async bytes => new Uint8Array(createHash('sha256').update(bytes).digest())
const key = Uint8Array.from({ length: 32 }, (_, index) => index)

test('the commitment matches the server\'s test vector and HMAC-SHA256', async () => {
  const commitment = Buffer.from(await groupKeyCommitment(sha256, key)).toString('hex')
  assert.equal(commitment, '58058db65a5b76825768d9a22287543c3a83aac9a8cb529b0f111a86e054cb48')
  assert.equal(commitment, createHmac('sha256', Buffer.from(key)).update('xim-group-key-commit-v1').digest('hex'))
})

test('a commitment checks only against its own key', async () => {
  const commitment = await groupKeyCommitment(sha256, key)
  assert.equal(await commitsTo(sha256, key, commitment), true)
  const other = key.slice()
  other[0] ^= 1
  assert.equal(await commitsTo(sha256, other, commitment), false)
  assert.equal(await commitsTo(sha256, key, commitment.slice(1)), false)
})
