import { decodeBytes, encodeBytes } from '../../../e2ee/binary.ts'
import { validEncryptionConversation, validEncryptionID } from '../../../e2ee/identity.ts'
import type { SealedMessage } from './keys-port.ts'

/** A group-key message as OpenIM carries it (contentType 110, customElem.data), design §5:
 * { e2ee: 2, c: conversation, v: group-key version, n: nonce, ct: ciphertext, s: signature, d: device }.
 */
export interface Envelope extends SealedMessage {
  conversationID: string
  version: number
  deviceID: string
}

/** Matches chat's bounded custom-content limit. */
const maximumContent = 1024 * 1024
const b64 = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)

export function writeEnvelope (envelope: Envelope) {
  if (!validEncryptionConversation(envelope.conversationID) || !validEncryptionID(envelope.deviceID) || !Number.isSafeInteger(envelope.version) || envelope.version < 1)
    throw new Error('Invalid encrypted message envelope')
  const data = JSON.stringify({ e2ee: 2, c: envelope.conversationID, v: envelope.version, n: b64(envelope.nonce), ct: b64(envelope.ciphertext), s: b64(envelope.signature), d: envelope.deviceID })
  const customElem = { data, extension: '', description: '' }
  const content = JSON.stringify(customElem)
  if (new TextEncoder().encode(content).byteLength > maximumContent)
    throw new Error('Encrypted message exceeds the history transport limit')
  return { content, customElem }
}

/** The envelope's format version, or undefined when the data is not an encrypted envelope. */
export function envelopeFormat (data: unknown): number | undefined {
  if (typeof data !== 'string' || data.length > maximumContent)
    return undefined
  try {
    const value = JSON.parse(data)
    return typeof value?.e2ee === 'number' ? value.e2ee : undefined
  } catch {
    return undefined
  }
}

export function readEnvelope (data: unknown): Envelope {
  if (typeof data !== 'string' || new TextEncoder().encode(data).byteLength > maximumContent)
    throw new Error('Invalid encrypted message envelope')
  const value = JSON.parse(data)
  if (value?.e2ee !== 2 || !validEncryptionConversation(value.c) || !validEncryptionID(value.d)
    || !Number.isSafeInteger(value.v) || value.v < 1)
    throw new Error('Invalid encrypted message envelope')
  const envelope = {
    conversationID: value.c as string, version: value.v as number, deviceID: value.d as string,
    nonce: new Uint8Array(decodeBytes(value.n, 12)),
    ciphertext: new Uint8Array(decodeBytes(value.ct, undefined, maximumContent)),
    signature: new Uint8Array(decodeBytes(value.s, 64)),
  }
  if (envelope.ciphertext.byteLength < 16)
    throw new Error('Invalid encrypted message envelope')
  return envelope
}
