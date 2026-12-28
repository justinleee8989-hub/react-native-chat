import { decodeBytes, encodeBytes } from '../../../e2ee/binary.ts'

// Checks on what the page sends the vault: anything out of shape is refused as 'Invalid', the same
// failure a bad key call gives, so the page learns nothing more from it.

const maximumValue = 8 * 1024 * 1024
const scopePattern = /^[a-f0-9]{64}$/

export function invalid (): never {
  throw new Error('Invalid')
}
export const text = (value: unknown, max = 512) => typeof value === 'string' && value.length <= max ? value : invalid()
export const scopeOf = (value: unknown) => typeof value === 'string' && scopePattern.test(value) ? value : invalid()
export const bytesOf = (value: unknown, max = maximumValue) => value instanceof Uint8Array && value.byteLength <= max ? value : invalid()
export const b64 = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)
export const unb64 = (value: unknown, max = 64 * 1024) => new Uint8Array(decodeBytes(value, undefined, max))
