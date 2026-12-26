import type { EncryptedAttachmentDescriptor } from '../../../domain/types.ts'
import { encryptedAttachment } from '../../../e2ee/message-content.ts'
import { onlyKeys } from './wire-values.ts'

export interface WebMediaRangeRequest { start: number, length: number, role?: 'original' | 'thumbnail' }
export function encodeWebMediaRange (value: WebMediaRangeRequest): string {
  if (!value || !onlyKeys(value, ['start', 'length', 'role']) || !Number.isSafeInteger(value.start) || value.start < 0
    || !Number.isSafeInteger(value.length) || value.length < 0 || value.length > 65536 || (value.role !== undefined && !['original', 'thumbnail'].includes(value.role)))
    throw new Error('Invalid media read request')
  return JSON.stringify(value)
}
export function decodeWebMediaRange (json: string): WebMediaRangeRequest {
  if (typeof json !== 'string' || json.length > 128)
    throw new Error('Invalid media read request')
  const value = JSON.parse(json)
  encodeWebMediaRange(value)
  return value
}
/**
 * `protocols`: mediaURLProtocols(apiURL) — HTTPS only unless the app's own API is plain HTTP. Always
 * passed, so no caller falls back to a rule other than the app's.
 */
export function encodeWebMediaDescriptor (media: EncryptedAttachmentDescriptor, protocols: readonly string[]): Uint8Array<ArrayBuffer> {
  const value = encryptedAttachment({ v: 1, type: media.kind ?? 'file', media }).media
  const url = new URL(value.url)
  const allowed = protocols.map(protocol => protocol.replace(/:$/, '').toUpperCase()).join(' or ')
  if (value.size < 0 || url.username || url.password || url.hash || !protocols.includes(url.protocol))
    throw new Error(`Encrypted media requires an ${allowed} object URL`)
  if (value.thumb) {
    const thumbnail = new URL(value.thumb)
    if (!protocols.includes(thumbnail.protocol) || thumbnail.username || thumbnail.password || thumbnail.hash)
      throw new Error(`Encrypted preview requires an ${allowed} object URL`)
  }
  const encoded = new TextEncoder().encode(JSON.stringify(value))
  if (encoded.byteLength > 16384) {
    encoded.fill(0)
    throw new Error('Encrypted media descriptor is too large')
  }
  return encoded
}
export function decodeWebMediaDescriptor (bytes: unknown, protocols: readonly string[]): EncryptedAttachmentDescriptor {
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength || bytes.byteLength > 16384)
    throw new Error('Invalid media descriptor')
  const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  const checked = encodeWebMediaDescriptor(value, protocols)
  checked.fill(0)
  return value
}
