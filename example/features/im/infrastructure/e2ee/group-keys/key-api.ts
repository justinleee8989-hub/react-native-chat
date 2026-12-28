import { decodeBytes, encodeBytes, requestE2EE, type E2EETransport } from '../api-transport.ts'

/** The chat server's group-key endpoints (/e2ee/key/*) and the device registry they rely on.
 * Bytes travel as standard base64, as protobuf JSON encodes them.
 */
export interface AEK { version: number, public: Uint8Array, signature: Uint8Array }
export interface AccountKeys { sskPublic: Uint8Array, aeks: AEK[], sealed: Uint8Array }
export interface MemberAccount { userID: string, sskPublic: Uint8Array, aek: AEK, oldestVersion: number }
/** One member's copy of a group key version, as a device seals and sends it. */
export interface GroupKeyWrap { conversationID: string, userID: string, version: number, aekVersion: number, wrap: Uint8Array }
/**
 * A copy as the server lists it, with its version's commitment (`commitment.ts`). Every copy has
 * one: a server that leaves it out must not skip the check that the copy holds the audited key.
 */
export interface GroupKeyCopy extends GroupKeyWrap { keyCommitment: Uint8Array }
export interface GroupState {
  version: number
  rekey: boolean
  members: MemberAccount[]
  /** Members with an account key but no usable copy of the latest version. */
  missing: string[]
  /** Members who have not turned encryption on; they cannot get a copy. */
  withoutKey: string[]
  auditKeyVersion: number
  auditPublic?: Uint8Array
}
export interface PublicDevice { deviceID: string, dskPublic: Uint8Array, encryptionPublic: Uint8Array, certificate: Uint8Array, platform: string, active: boolean, issuedAt: number }
export interface DirectoryEntry {
  userID: string
  sskPublic: Uint8Array
  /** Signing keys an account reset replaced, each good for messages sent before `until`. */
  previousSsks: { sskPublic: Uint8Array, until: number }[]
  devices: PublicDevice[]
  revocations: { deviceID: string, signature: Uint8Array, createdAt: number }[]
}
/** A verification code sent to the account's own email or phone (account reset). */
export type ResetProof = { email: string, code: string } | { areaCode: string, phoneNumber: string, code: string }

/** The chat server's group-key errors a device acts on. */
export const groupKeyCode = { conflict: 20215, members: 20216 }

const bytes = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)
const read = (value: unknown, length?: number, max = 4096) => new Uint8Array(decodeBytes(value, length, max))
const readOptional = (value: unknown, length?: number, max = 4096) => value === undefined || value === null || value === '' ? new Uint8Array() : read(value, length, max)
const count = (value: unknown) => {
  // protobuf JSON writes int64 as a string.
  const number = typeof value === 'string' ? Number(value) : value ?? 0
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 0)
    throw new Error('Invalid encryption response')
  return number
}
const text = (value: unknown) => {
  if (typeof value !== 'string')
    throw new Error('Invalid encryption response')
  return value
}
const list = (value: unknown): unknown[] => value === undefined || value === null ? [] : Array.isArray(value) ? value : (() => {
  throw new Error('Invalid encryption response')
})()

const aekOf = (value: any): AEK => ({ version: count(value?.version), public: read(value?.public, 32), signature: read(value?.signature, 64) })
const memberOf = (value: any): MemberAccount => ({ userID: text(value?.userID), sskPublic: read(value?.sskPublic, 32), aek: aekOf(value?.aek), oldestVersion: count(value?.oldestVersion) })
// A missing or malformed commitment reads as no bytes, which commit to no key: that copy is unusable
// (`commitsTo` fails) while the other copies in the list still open.
const commitmentOf = (value: unknown) => {
  try {
    return read(value, 32)
  } catch {
    return new Uint8Array()
  }
}
const copyOf = (value: any): GroupKeyCopy => ({ conversationID: text(value?.conversationID), userID: text(value?.userID), version: count(value?.version), aekVersion: count(value?.aekVersion), wrap: read(value?.wrap, undefined, 256),
  keyCommitment: commitmentOf(value?.keyCommitment) })
const copyJSON = (copy: GroupKeyWrap) => ({ conversationID: copy.conversationID, userID: copy.userID, version: copy.version, aekVersion: copy.aekVersion, wrap: bytes(copy.wrap) })

export function createKeyAPI (auth: E2EETransport) {
  return {
    async accountSet (input: { deviceID: string, sskPublic: Uint8Array, aek: AEK, sealed: Uint8Array }) {
      await requestE2EE(auth, 'key/account/set', { deviceID: input.deviceID, sskPublic: bytes(input.sskPublic),
        aek: { version: input.aek.version, public: bytes(input.aek.public), signature: bytes(input.aek.signature) }, sealed: bytes(input.sealed) })
    },
    /** Replace the account keys after the recovery code and every device were lost. */
    async accountReset (input: { deviceID: string, sskPublic: Uint8Array, aek: AEK, sealed: Uint8Array, proof: ResetProof }) {
      const { proof } = input
      await requestE2EE(auth, 'account/reset', { deviceID: input.deviceID, sskPublic: bytes(input.sskPublic),
        aek: { version: input.aek.version, public: bytes(input.aek.public), signature: bytes(input.aek.signature) }, sealed: bytes(input.sealed),
        ...'email' in proof ? { email: proof.email } : { areaCode: proof.areaCode, phoneNumber: proof.phoneNumber }, verifyCode: proof.code })
    },
    async accountGet (): Promise<AccountKeys | undefined> {
      const data = await requestE2EE(auth, 'key/account/get', {})
      if (!data?.exists)
        return undefined
      return { sskPublic: read(data.sskPublic, 32), aeks: list(data.aeks).map(aekOf), sealed: read(data.sealed, undefined, 64 * 1024) }
    },
    async accountPublic (userIDs: string[]): Promise<MemberAccount[]> {
      const data = await requestE2EE(auth, 'key/account/public', { userIDs })
      return list(data?.accounts).map(memberOf)
    },
    async groupState (deviceID: string, conversationID: string): Promise<GroupState> {
      const data = await requestE2EE(auth, 'key/group/state', { deviceID, conversationID })
      const auditKeyVersion = count(data?.auditKeyVersion)
      return {
        version: count(data?.version), rekey: data?.rekey === true, members: list(data?.members).map(memberOf),
        missing: list(data?.missing).map(text), withoutKey: list(data?.withoutKey).map(text),
        auditKeyVersion, auditPublic: auditKeyVersion ? read(data?.auditPublic, 32) : undefined,
      }
    },
    async groupPut (input: { deviceID: string, conversationID: string, version: number, reason: 'create' | 'remove' | 'revoke', auditKeyVersion: number, auditWrap: Uint8Array, keyCommitment: Uint8Array, copies: GroupKeyWrap[] }) {
      await requestE2EE(auth, 'key/group/put', { deviceID: input.deviceID, conversationID: input.conversationID, version: input.version, reason: input.reason,
        auditKeyVersion: input.auditKeyVersion, auditWrap: bytes(input.auditWrap), keyCommitment: bytes(input.keyCommitment), copies: input.copies.map(copyJSON) })
    },
    async groupAdd (deviceID: string, conversationID: string, copies: GroupKeyWrap[]) {
      await requestE2EE(auth, 'key/group/add', { deviceID, conversationID, copies: copies.map(copyJSON) })
    },
    /** One conversation's copies, or one page over every conversation. */
    async groupList (deviceID: string, conversationID = '', after = '', limit = 0): Promise<{ copies: GroupKeyCopy[], next: string }> {
      const data = await requestE2EE(auth, 'key/group/list', { deviceID, conversationID, after, limit })
      return { copies: list(data?.copies).map(copyOf), next: typeof data?.next === 'string' ? data.next : '' }
    },
    async deviceRegister (input: { deviceID: string, dskPublic: Uint8Array, encryptionPublic: Uint8Array, certificate: Uint8Array, platform: string, issuedAt: number }) {
      await requestE2EE(auth, 'device/register', { deviceID: input.deviceID, dskPub: bytes(input.dskPublic), encPub: bytes(input.encryptionPublic),
        cert: bytes(input.certificate), platform: input.platform, issuedAt: input.issuedAt })
    },
    /** Lets this sign-in in: a pending one reaches nothing else, IM token included. */
    async sessionApprove (deviceID: string, signature: Uint8Array): Promise<{ deletionCanceled: boolean }> {
      const data = await requestE2EE(auth, 'session/approve', { deviceID, signature: bytes(signature) })
      return { deletionCanceled: data?.deletionCanceled === true }
    },
    async deviceRevoke (input: { deviceID: string, targetDeviceID: string, signature: Uint8Array, createdAt: number }) {
      await requestE2EE(auth, 'device/revoke', { deviceID: input.deviceID, targetDeviceID: input.targetDeviceID, sig: bytes(input.signature), createdAt: input.createdAt })
    },
    async deviceFind (userIDs: string[]): Promise<DirectoryEntry[]> {
      const data = await requestE2EE(auth, 'device/find', { userIDs })
      return list(data?.users).map((entry: any) => ({
        userID: text(entry?.userID), sskPublic: read(entry?.sskPub, 32),
        previousSsks: list(entry?.previousSsks).map((previous: any) => ({ sskPublic: read(previous?.sskPub, 32), until: count(previous?.until) })),
        devices: list(entry?.devices).map((device: any) => ({
          deviceID: text(device?.deviceID), dskPublic: read(device?.dskPub, 32), encryptionPublic: read(device?.encPub, 32),
          certificate: readOptional(device?.cert), platform: typeof device?.platform === 'string' ? device.platform : '',
          active: count(device?.status) === 1, issuedAt: count(device?.issuedAt),
        })),
        revocations: list(entry?.revocations).map((revoked: any) => ({ deviceID: text(revoked?.deviceID), signature: read(revoked?.sig, 64), createdAt: count(revoked?.createdAt) })),
      }))
    },
  }
}
export type KeyAPI = ReturnType<typeof createKeyAPI>

/** Sends group-key copies to the chat server: it bounds one request, so large groups go in slices. */
export async function sendGroupCopies (api: Pick<KeyAPI, 'groupAdd'>, deviceID: string, conversationID: string, copies: GroupKeyWrap[]) {
  for (let index = 0; index < copies.length; index += 500)
    await api.groupAdd(deviceID, conversationID, copies.slice(index, index + 500))
}
