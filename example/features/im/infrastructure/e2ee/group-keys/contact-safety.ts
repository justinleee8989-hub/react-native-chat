import { ProductError } from '../../../shared/product-error.ts'
import type { KeyAPI } from './key-api.ts'

export interface ContactSafetyState { decimal: string, qrPayload: string, changed: boolean, verified: boolean, previouslyVerified: boolean }

/** What this device remembers about one contact: the signing key it first saw and whether the
 * user compared numbers. Public data only. */
export interface ContactRecord { ssk: string, verified: boolean, previouslyVerified: boolean }
export interface ContactSafetyStore {
  read: (peer: string) => Promise<ContactRecord | undefined>
  write: (peer: string, record: ContactRecord) => Promise<void>
}

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const digest = async (algorithm: 'SHA-256' | 'SHA-512', bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest(algorithm, new Uint8Array(bytes)))

/** 60 digits from both account signing keys, the same on both sides (order-independent). */
async function safetyNumber (self: string, selfSSK: Uint8Array, peer: string, peerSSK: Uint8Array) {
  const sides = [[self, hex(selfSSK)], [peer, hex(peerSSK)]].sort((left, right) => left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)
  const input = new TextEncoder().encode(['xim/safety/v2', ...sides.flat()].join('\n'))
  const wide = await digest('SHA-512', input)
  let decimal = ''
  for (let index = 0; index < 12; index++) {
    let chunk = 0
    for (let offset = 0; offset < 5; offset++)
      chunk = chunk * 256 + wide[index * 5 + offset]
    decimal += String(chunk % 100000).padStart(5, '0')
  }
  return { decimal, qrPayload: `xim://safety/2/${hex(await digest('SHA-256', input))}` }
}

/** Contact verification on group keys: the identity is the account signing key (SSK). */
export async function inspectContactSafety (api: KeyAPI, store: ContactSafetyStore, self: string, peer: string, proof?: string): Promise<ContactSafetyState> {
  if (!peer || peer === self)
    throw new ProductError('e2ee.peerNotEnrolled')
  const accounts = await api.accountPublic([self, peer])
  const mine = accounts.find(account => account.userID === self)
  const theirs = accounts.find(account => account.userID === peer)
  if (!mine)
    throw new ProductError('e2ee.deviceSetupRequired')
  if (!theirs)
    throw new ProductError('e2ee.peerNotEnrolled')
  const number = await safetyNumber(self, mine.sskPublic, peer, theirs.sskPublic)
  const ssk = hex(theirs.sskPublic)
  let record = await store.read(peer)
  if (!record) {
    record = { ssk, verified: false, previouslyVerified: false }
    await store.write(peer, record)
  }
  const changed = record.ssk !== ssk
  if (proof !== undefined) {
    if (proof !== number.qrPayload && proof.replace(/[ \t\r\n\f\v]/g, '') !== number.decimal)
      throw new ProductError('e2ee.safetyNoMatch')
    record = { ssk, verified: true, previouslyVerified: record.previouslyVerified || record.verified }
    await store.write(peer, record)
    return { ...number, changed: false, verified: true, previouslyVerified: record.previouslyVerified }
  }
  return { ...number, changed, verified: !changed && record.verified, previouslyVerified: record.previouslyVerified || (changed && record.verified) }
}
