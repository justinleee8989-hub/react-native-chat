import { decodeBytes, encodeHex } from './binary.ts'

/** A pairing QR code carries the new device's signed request (pairing.rs, "xim-pair-v2.").
 * Reading the fields here only routes and screens the request; the approving device's key
 * code checks its signature before it seals anything. */
const qrPrefix = 'xim-pair:'
const requestPrefix = 'xim-pair-v2.'
const maxRequest = 2048
const maxLifetime = 10 * 60 * 1000

function base64url (text: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(text))
    throw new Error('Invalid encryption pairing code')
  const standard = text.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(standard + '='.repeat((4 - standard.length % 4) % 4)), char => char.charCodeAt(0))
}

function fields (bytes: Uint8Array, count: number) {
  const out: Uint8Array[] = []
  let offset = 0
  for (let index = 0; index < count; index++) {
    if (offset + 2 > bytes.length)
      throw new Error('Invalid encryption pairing code')
    const length = (bytes[offset] << 8) | bytes[offset + 1]
    if (offset + 2 + length > bytes.length)
      throw new Error('Invalid encryption pairing code')
    out.push(bytes.subarray(offset + 2, offset + 2 + length))
    offset += 2 + length
  }
  return out
}

const time = (bytes: Uint8Array) => {
  if (bytes.length !== 8)
    throw new Error('Invalid encryption pairing code')
  const value = new DataView(bytes.buffer, bytes.byteOffset, 8).getBigInt64(0)
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new Error('Invalid encryption pairing code')
  return Number(value)
}

/** The request inside a QR code, for this account and server, not yet expired. */
export function parsePairingQR (value: string, userID: string, server: string, now = Date.now()) {
  if (!value.startsWith(qrPrefix + requestPrefix) || value.length > maxRequest + qrPrefix.length)
    throw new Error('Invalid encryption pairing code')
  const request = value.slice(qrPrefix.length)
  const [serverField, user, device, dsk, pairing, requestID, issued, expires] = fields(base64url(request.slice(requestPrefix.length)), 8)
  const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  const issuedAt = time(issued)
  const expiresAt = time(expires)
  const deviceID = decode(device)
  if (decode(user) !== userID || decode(serverField) !== server.replace(/\/+$/, '') || !deviceID || /[:#]/.test(deviceID)
    || dsk.length !== 32 || pairing.length !== 32 || requestID.length !== 32
    || expiresAt <= issuedAt || expiresAt - issuedAt > maxLifetime || expiresAt <= now)
    throw new Error('Invalid encryption pairing identity or expiry')
  return { request, deviceID, expiresAt, requestID: encodeHex(requestID) }
}

export function formatPairingQR (request: string, userID: string, server: string) {
  const qr = qrPrefix + request
  return { ...parsePairingQR(qr, userID, server), qr }
}

/** The approval relayed by the server: the AEK version it was sealed at, then the response. */
export function pairingResponse (notice: unknown, userID: string, deviceID: string, requestID: string): { envelope: ArrayBuffer, keyVersion: number } | undefined {
  try {
    const event = typeof notice === 'string' ? JSON.parse(notice) : notice
    if (event?.key !== 'xim.e2ee.pair')
      return
    const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
    if (data?.userID !== userID || data.deviceID !== deviceID || data.requestID !== requestID
      || !Number.isSafeInteger(data.keyVersion) || data.keyVersion < 1)
      return
    return { envelope: decodeBytes(data.envelope, undefined, 16384), keyVersion: data.keyVersion }
  } catch {
    return undefined
  }
}

/** keyVersion (8 bytes, big-endian) ‖ response, as the server checks it. */
export function pairingEnvelope (keyVersion: number, response: Uint8Array) {
  const envelope = new Uint8Array(8 + response.length)
  new DataView(envelope.buffer).setBigUint64(0, BigInt(keyVersion))
  envelope.set(response, 8)
  return envelope
}
