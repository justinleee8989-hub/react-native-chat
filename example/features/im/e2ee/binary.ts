export function encodeBytes (value: ArrayBuffer): string {
  const bytes = new Uint8Array(value)
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192)
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(binary)
}

export function decodeBytes (value: unknown, length?: number, maxLength = length ?? 4096): ArrayBuffer {
  if (typeof value !== 'string' || !value || value.length > Math.ceil(maxLength / 3) * 4)
    throw new Error('Invalid encryption response')
  const bytes = Uint8Array.from(atob(value), char => char.charCodeAt(0))
  if (bytes.length > maxLength || (length !== undefined && bytes.length !== length))
    throw new Error('Invalid encryption response')
  return bytes.buffer
}


export function encodeHex (value: ArrayBufferLike | ArrayLike<number>): string {
  // A buffer has no length. `instanceof ArrayBuffer` misses one from another realm (worker,
  // jsdom against Node's WebCrypto) and SharedArrayBuffer, which would hash as ''.
  const bytes = 'length' in value ? value : new Uint8Array(value)
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

/** A device ID is `xd_` and 16 random bytes in hex; the local validators expect exactly this. */
export const deviceIDFrom = (random: ArrayLike<number>) => `xd_${encodeHex(random)}`

/** Whether two byte strings hold the same bytes. */
export const sameBytes = (a: ArrayLike<number>, b: ArrayLike<number>) =>
  a.length === b.length && Array.prototype.every.call(a, (value: number, index: number) => value === b[index])

/**
 * `sameBytes` in constant time over the bytes, for values derived from a secret (a key commitment):
 * how long a mismatch takes to show must not say where it is.
 */
export function sameBytesConstantTime (expected: ArrayLike<number>, actual: ArrayLike<number>) {
  if (actual.length !== expected.length)
    return false
  let difference = 0
  for (let index = 0; index < expected.length; index++)
    difference |= expected[index] ^ actual[index]
  return difference === 0
}
