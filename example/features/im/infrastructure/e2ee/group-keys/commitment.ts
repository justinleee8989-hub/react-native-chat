import type { Sha256 } from '../../../e2ee/pairing-signal.ts'

export type { Sha256 }
/** A platform hash function over bytes, such as SHA-512 for safety numbers. */
export type Digest = (bytes: Uint8Array) => Promise<Uint8Array>

/**
 * The key commitment of a group key version: HMAC-SHA256 keyed with the 32-byte group key over the
 * ASCII bytes "xim-group-key-commit-v1". The creator sends it with the version; the server checks it
 * against the key in the audit copy, and each member against the key in its own copy, so the audit
 * copy cannot hold another key than the members' (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-7).
 * Built on the platform's SHA-256: React Native has no crypto.subtle.
 */

const label = new TextEncoder().encode('xim-group-key-commit-v1')
const block = 64

export async function groupKeyCommitment (sha256: Sha256, groupKey: Uint8Array) {
  if (groupKey.length !== 32)
    throw new Error('A group key is 32 bytes')
  const inner = new Uint8Array(block + label.length)
  const outer = new Uint8Array(block + 32)
  for (let index = 0; index < block; index++) {
    const byte = index < groupKey.length ? groupKey[index] : 0
    inner[index] = byte ^ 0x36
    outer[index] = byte ^ 0x5c
  }
  inner.set(label, block)
  try {
    outer.set(await sha256(inner), block)
    return await sha256(outer)
  } finally {
    inner.fill(0)
    outer.fill(0)
  }
}

/** Whether two commitments are equal, in constant time over their 32 bytes. */
export function sameCommitment (expected: Uint8Array, commitment: Uint8Array) {
  if (commitment.length !== expected.length)
    return false
  let difference = 0
  for (let index = 0; index < expected.length; index++)
    difference |= expected[index] ^ commitment[index]
  return difference === 0
}

/** Whether `commitment` is the commitment of `groupKey`, in constant time over its 32 bytes. */
export async function commitsTo (sha256: Sha256, groupKey: Uint8Array, commitment: Uint8Array) {
  return sameCommitment(await groupKeyCommitment(sha256, groupKey), commitment)
}
