import { ProductError } from '../../../shared/product-error.ts'
import type { KeyAPI } from './key-api.ts'

export interface ContactSafetyState { decimal: string, qrPayload: string, changed: boolean, verified: boolean, previouslyVerified: boolean }
/**
 * What the user did on the safety number page, besides looking: compared a number or scanned a code
 * (`proof`), or took a changed key as the contact's own without comparing (`accept`). One or the other.
 */
export type ContactSafetyAction = { proof: string, accept?: never } | { accept: true, proof?: never }

/** What this device remembers about one contact: the signing key it first saw and whether the
 * user compared numbers. Public data only. */
export interface ContactRecord { ssk: string, verified: boolean, previouslyVerified: boolean }
export interface ContactSafetyStore {
  read: (peer: string) => Promise<ContactRecord | undefined>
  write: (peer: string, record: ContactRecord) => Promise<void>
}

const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
/** The platform's digests: React Native has no `crypto.subtle`, and calling it there failed the page
 * with 操作失败 on both phones (2026-12-12). */
export interface SafetyDigests { sha256: (bytes: Uint8Array) => Promise<Uint8Array>, sha512: (bytes: Uint8Array) => Promise<Uint8Array> }

/** 60 digits from both account signing keys, the same on both sides (order-independent). */
async function safetyNumber (digests: SafetyDigests, self: string, selfSSK: Uint8Array, peer: string, peerSSK: Uint8Array) {
  const sides = [[self, hex(selfSSK)], [peer, hex(peerSSK)]].sort((left, right) => left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0)
  const input = new TextEncoder().encode(['xim/safety/v2', ...sides.flat()].join('\n'))
  const wide = await digests.sha512(input)
  let decimal = ''
  for (let index = 0; index < 12; index++) {
    let chunk = 0
    for (let offset = 0; offset < 5; offset++)
      chunk = chunk * 256 + wide[index * 5 + offset]
    decimal += String(chunk % 100000).padStart(5, '0')
  }
  return { decimal, qrPayload: `xim://safety/2/${hex(await digests.sha256(input))}` }
}

/** A member whose account signing key is not the one this device recorded for them. */
export interface IdentityChange { userID: string, verified: boolean }

/**
 * Compares members' account signing keys with what this device recorded (trust on first use)
 * before a group key is sealed to them (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-6). A member seen
 * for the first time is recorded; a member whose key changed is returned, the record kept as it was
 * until the user looks at the safety number again (安全码): re-verifies, or accepts the new key.
 */
export async function checkMemberIdentities (store: ContactSafetyStore, self: string, members: { userID: string, sskPublic: Uint8Array }[]): Promise<IdentityChange[]> {
  const changes: IdentityChange[] = []
  for (const member of members) {
    if (!member.userID || member.userID === self)
      continue
    const ssk = hex(member.sskPublic)
    const record = await store.read(member.userID)
    if (!record)
      await store.write(member.userID, { ssk, verified: false, previouslyVerified: false })
    else if (record.ssk !== ssk)
      changes.push({ userID: member.userID, verified: record.verified })
  }
  return changes
}

/**
 * Contact verification on group keys: the identity is the account signing key (SSK). A `proof`
 * marks the contact verified when it matches; `accept` takes a changed key as the contact's own
 * (no longer verified).
 */
export async function inspectContactSafety (api: KeyAPI, store: ContactSafetyStore, digests: SafetyDigests, self: string, peer: string, action?: ContactSafetyAction): Promise<ContactSafetyState> {
  if (!peer || peer === self)
    throw new ProductError('e2ee.peerNotEnrolled')
  const accounts = await api.accountPublic([self, peer])
  const mine = accounts.find(account => account.userID === self)
  const theirs = accounts.find(account => account.userID === peer)
  if (!mine)
    throw new ProductError('e2ee.deviceSetupRequired')
  if (!theirs)
    throw new ProductError('e2ee.peerNotEnrolled')
  const number = await safetyNumber(digests, self, mine.sskPublic, peer, theirs.sskPublic)
  const ssk = hex(theirs.sskPublic)
  let record = await store.read(peer)
  if (!record) {
    record = { ssk, verified: false, previouslyVerified: false }
    await store.write(peer, record)
  }
  const changed = record.ssk !== ssk
  const proof = action?.proof
  if (proof !== undefined) {
    if (proof !== number.qrPayload && proof.replace(/[ \t\r\n\f\v]/g, '') !== number.decimal)
      throw new ProductError('e2ee.safetyNoMatch')
    record = { ssk, verified: true, previouslyVerified: record.previouslyVerified || record.verified }
    await store.write(peer, record)
    return { ...number, changed: false, verified: true, previouslyVerified: record.previouslyVerified }
  }
  if (action?.accept && changed) {
    record = { ssk, verified: false, previouslyVerified: record.previouslyVerified || record.verified }
    await store.write(peer, record)
    return { ...number, changed: false, verified: false, previouslyVerified: record.previouslyVerified }
  }
  return { ...number, changed, verified: !changed && record.verified, previouslyVerified: record.previouslyVerified || (changed && record.verified) }
}
