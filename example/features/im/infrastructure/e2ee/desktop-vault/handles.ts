import { encodeHex } from '../../../e2ee/binary.ts'
import { invalid } from './values.ts'

const handleSize = 24
const handleTag = [0x58, 0x49, 0x4d, 0x56] // "XIMV"
const codeTag = 'xim-vault:'

/**
 * The opaque handles the page holds in place of the vault's secrets and recovery codes, and the
 * recovery code that goes with each set of account secrets.
 */
export function createHandles (random: (length: number) => Uint8Array) {
  // Handle → secret, and back, so one secret keeps one handle while the vault runs.
  const secrets = new Map<string, Uint8Array>()
  const secretHandles = new Map<string, Uint8Array>()
  const codes = new Map<string, string>()
  const codeHandles = new Map<string, string>()
  const handle = (secret: Uint8Array) => {
    const known = secretHandles.get(encodeHex(secret))
    if (known)
      return known.slice()
    const value = new Uint8Array(handleSize)
    value.set(handleTag)
    value.set(random(handleSize - handleTag.length), handleTag.length)
    secrets.set(encodeHex(value), secret.slice())
    secretHandles.set(encodeHex(secret), value)
    return value.slice()
  }
  const codeHandle = (code: string) => {
    const known = codeHandles.get(code)
    if (known)
      return known
    const value = codeTag + encodeHex(random(20))
    codes.set(value, code)
    codeHandles.set(code, value)
    return value
  }
  const isHandle = (value: unknown): value is Uint8Array => value instanceof Uint8Array && value.byteLength === handleSize
    && handleTag.every((byte, index) => value[index] === byte)
  /** A handle's secret; anything else is the page's own bytes, passed on as they are. */
  const resolve = (value: unknown) => {
    if (!isHandle(value))
      return value
    return secrets.get(encodeHex(value))?.slice() ?? invalid()
  }
  const resolveCode = (value: unknown) => {
    if (typeof value === 'string' && value.startsWith(codeTag))
      return codes.get(value) ?? invalid()
    return value
  }
  /** Only a handle: the page never held these bytes, so it cannot pass them in plain. */
  const secretOf = (value: unknown) => isHandle(value) ? resolve(value) as Uint8Array : invalid()

  // The recovery code that goes with account secrets, as the vault made, opened or stored them:
  // secrets are sealed (sealSecrets) and stored (account.write) only with their own code, so the
  // page cannot seal them under a code it chose and open them elsewhere.
  const codeOf = new Map<string, string>()
  const pair = (secrets: Uint8Array, code: string) => codeOf.set(encodeHex(secrets), code)
  const pairedWith = (secrets: Uint8Array) => codeOf.get(encodeHex(secrets))
  const pairedCode = (secrets: Uint8Array, code: unknown) => {
    const resolved = resolveCode(code)
    if (typeof resolved !== 'string' || pairedWith(secrets) !== resolved)
      invalid()
    return resolved
  }

  return { handle, codeHandle, isHandle, resolve, resolveCode, secretOf, pair, pairedWith, pairedCode }
}
export type Handles = ReturnType<typeof createHandles>
