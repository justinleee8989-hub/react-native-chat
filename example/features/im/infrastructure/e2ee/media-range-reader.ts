import type { EncryptedAttachmentDescriptor } from '../../domain/types.ts'
import { decodeBytes } from '../../e2ee/binary.ts'

export interface MediaRangePlan {
  start: bigint
  end: bigint
  total: bigint
}

export interface MediaRangeCipher {
  plan: (total: bigint, start: bigint, length: bigint) => MediaRangePlan
  open: (request: { plaintextBytes: bigint, start: bigint, length: bigint, ciphertext: ArrayBuffer, fileKey: ArrayBuffer, noncePrefix: ArrayBuffer }, signal: AbortSignal) => Promise<ArrayBuffer>
}

export type MediaRangeFetch = (url: string, init: { headers: Record<string, string>, credentials: 'omit', signal: AbortSignal }) => Promise<Pick<Response, 'status' | 'headers' | 'body'>>

const maximumRange = 1024 * 1024

function requireCurrent (current: () => boolean, signal: AbortSignal) {
  if (!current() || signal.aborted)
    throw new Error('Encrypted media request is no longer active')
}

async function downloadRange (
  fetch: MediaRangeFetch, url: string, range: MediaRangePlan,
  current: () => boolean, signal: AbortSignal
): Promise<ArrayBuffer> {
  const expected = Number(range.end - range.start + 1n)
  if (range.start < 0n || range.end < range.start || range.end >= range.total
    || !Number.isSafeInteger(expected) || expected < 1 || expected > maximumRange + 65536 + 17 * 16)
    throw new Error('Invalid encrypted media range')
  const response = await fetch(url, { headers: { Range: `bytes=${range.start}-${range.end}`, 'Accept-Encoding': 'identity' }, credentials: 'omit', signal })
  requireCurrent(current, signal)
  if (response.status !== 206 || response.headers.get('Content-Range') !== `bytes ${range.start}-${range.end}/${range.total}`
    || !response.body || ![null, 'identity'].includes(response.headers.get('Content-Encoding')))
    throw new Error('Object storage did not return the requested encrypted range')
  const length = response.headers.get('Content-Length')
  if (length !== null && length !== String(expected))
    throw new Error('Encrypted range length does not match')
  const bytes = new Uint8Array(expected)
  const reader = response.body.getReader()
  let received = 0
  try {
    for (;;) {
      requireCurrent(current, signal)
      const { done, value } = await reader.read()
      if (done)
        break
      if (value.byteLength > expected - received)
        throw new Error('Encrypted range exceeds its authenticated size')
      bytes.set(value, received)
      received += value.byteLength
    }
    if (received !== expected)
      throw new Error('Encrypted range is truncated')
    return bytes.buffer
  } finally {
    reader.releaseLock()
  }
}

/** The consumer owns the returned plaintext buffer and must clear it after use.
 * No decrypted file or persistent cache is created by a range read.
 */
export async function readAuthenticatedMediaRange (
  dependencies: { fetch: MediaRangeFetch, cipher: () => Promise<MediaRangeCipher> },
  media: EncryptedAttachmentDescriptor, start: number, length: number,
  current: () => boolean, signal?: AbortSignal
): Promise<ArrayBuffer> {
  if (![media.size, start, length].every(Number.isSafeInteger) || media.size < 0 || start < 0
    || length < 0 || length > maximumRange || (media.size === 0 ? start !== 0 || length !== 0 : length === 0 || start >= media.size || length > media.size - start)
    || !/^https?:\/\/[^\s]+$/.test(media.url))
    throw new Error('Invalid encrypted media range')
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort)
  if (signal?.aborted)
    abort()
  const timer = setTimeout(abort, 30000)
  let key: ArrayBuffer | undefined
  let plaintext: ArrayBuffer | undefined
  try {
    requireCurrent(current, controller.signal)
    const cipher = await dependencies.cipher()
    requireCurrent(current, controller.signal)
    const plan = cipher.plan(BigInt(media.size), BigInt(start), BigInt(length))
    const ciphertext = await downloadRange(dependencies.fetch, media.url, plan, current, controller.signal)
    requireCurrent(current, controller.signal)
    key = decodeBytes(media.key, 32)
    plaintext = await cipher.open({
      plaintextBytes: BigInt(media.size), start: BigInt(start), length: BigInt(length),
      ciphertext, fileKey: key, noncePrefix: decodeBytes(media.noncePrefix, 8),
    }, controller.signal)
    requireCurrent(current, controller.signal)
    if (plaintext.byteLength !== length)
      throw new Error('Invalid authenticated range length')
    return plaintext
  } catch (error) {
    if (plaintext)
      new Uint8Array(plaintext).fill(0)
    throw error
  } finally {
    if (key)
      new Uint8Array(key).fill(0)
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
    controller.abort()
  }
}
