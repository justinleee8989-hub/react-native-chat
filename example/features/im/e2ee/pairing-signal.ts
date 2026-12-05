import { decodeBytes, sameBytes } from './binary.ts'

/**
 * Approving a new device from a trusted one, without scanning. The six-digit check code both
 * screens show must come from a handshake the relaying server cannot steer, so it runs
 * commit-then-reveal (as in Matrix's SAS verification):
 *
 * 1. offer: the new device broadcasts SHA-256 of its signed pairing request.
 * 2. nonce: one trusted device, after the user taps it, answers with 32 random bytes.
 * 3. reveal: the new device sends the request itself to that device only.
 *
 * 4. close: the trusted device tells the new device the request is void (too many wrong codes,
 *    or "not me"), so it stops showing a code nobody can use. Payload byte 0 is the reason.
 * 5. withdraw: the new device left its confirm page (background, screen off, refresh, or let in),
 *    so its request is void; broadcast like the offer, with the same commitment, so a trusted
 *    device closes the prompt it shows for it instead of asking for a code that can no longer match.
 *
 * Both devices then derive the code from the request and the nonce. A server that swaps the
 * request must commit to its own before it sees the nonce, and the new device has committed
 * before the server can choose a nonce for it, so the server cannot search for a matching code.
 */
export type PairSignalKind = 'offer' | 'nonce' | 'reveal' | 'close' | 'withdraw'
export interface PairSignal {
  deviceID: string
  toDeviceID: string
  sessionID: string
  kind: PairSignalKind
  payload: Uint8Array
}
export type Sha256 = (bytes: Uint8Array) => Promise<Uint8Array>

const kinds: PairSignalKind[] = ['offer', 'nonce', 'reveal', 'close', 'withdraw']
/** Sent to every device of the account rather than to one. */
const broadcast = (kind: PairSignalKind) => kind === 'offer' || kind === 'withdraw'
const utf8 = (text: string) => new TextEncoder().encode(text)
const sessionFormat = /^[0-9a-f]{64}$/

/** A relayed signal addressed to this account (and, unless it is broadcast, to this device). */
export function parsePairSignal (notice: unknown, userID: string, deviceID: string): PairSignal | undefined {
  try {
    const event = typeof notice === 'string' ? JSON.parse(notice) : notice
    if (event?.key !== 'xim.e2ee.pair.signal')
      return
    const data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
    if (data?.userID !== userID || typeof data.deviceID !== 'string' || !data.deviceID || data.deviceID === deviceID
      || !kinds.includes(data.kind) || typeof data.sessionID !== 'string' || !sessionFormat.test(data.sessionID))
      return
    const toDeviceID = typeof data.toDeviceID === 'string' ? data.toDeviceID : ''
    if (broadcast(data.kind) ? toDeviceID !== '' : toDeviceID !== deviceID)
      return
    const payload = new Uint8Array(decodeBytes(data.payload, undefined, 4096))
    if (data.kind !== 'reveal' && payload.length !== 32)
      return
    return { deviceID: data.deviceID, toDeviceID, sessionID: data.sessionID, kind: data.kind, payload }
  } catch {
    return undefined
  }
}

/** Why a trusted device closed a request (payload byte 0 of a close signal). */
export type PairCloseReason = 'refused' | 'declined'
const closeReasons: PairCloseReason[] = ['refused', 'declined']
export const closePayload = (reason: PairCloseReason) => {
  const payload = new Uint8Array(32)
  payload[0] = closeReasons.indexOf(reason) + 1
  return payload
}
export const closeReason = (payload: Uint8Array): PairCloseReason => closeReasons[payload[0] - 1] ?? 'refused'

export const pairingCommitment = (qr: string, sha256: Sha256) => sha256(utf8(qr))

export async function sameCommitment (qr: string, commitment: Uint8Array, sha256: Sha256) {
  return sameBytes(await pairingCommitment(qr, sha256), commitment)
}

/** Six digits, shown as "123 456", from the request both devices agreed on and the nonce. */
/** How many digits the check code has (shown as two groups of three). */
export const pairingCodeLength = 6

export async function pairingCheckCode (qr: string, nonce: Uint8Array, sha256: Sha256) {
  const domain = utf8('xim/pair-check/v1\0')
  const request = utf8(qr)
  const input = new Uint8Array(domain.length + request.length + nonce.length)
  input.set(domain)
  input.set(request, domain.length)
  input.set(nonce, domain.length + request.length)
  const hash = await sha256(input)
  const value = ((hash[0] << 24) | (hash[1] << 16) | (hash[2] << 8) | hash[3]) >>> 0
  const digits = String(value % 10 ** pairingCodeLength).padStart(pairingCodeLength, '0')
  return `${digits.slice(0, 3)} ${digits.slice(3)}`
}
