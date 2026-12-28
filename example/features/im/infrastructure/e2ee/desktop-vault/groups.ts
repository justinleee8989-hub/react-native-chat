import type { Session } from '../../../domain/types.ts'
import { encodeHex, sameBytes } from '../../../e2ee/binary.ts'
import { E2EERequestError } from '../api-transport.ts'
import { groupKeyCommitment } from '../group-keys/commitment.ts'
import { createKeyAPI, groupKeyCode, type GroupKeyWrap, type MemberAccount } from '../group-keys/key-api.ts'
import type { Accounts } from './accounts.ts'
import { requestFailure } from './errors.ts'
import type { Handles } from './handles.ts'
import type { Sealing } from './sealing.ts'
import { b64, bytesOf, invalid, scopeOf, text, unb64 } from './values.ts'
import type { VaultHost } from './vault.ts'

/** Whether a sealed record's associated data names a conversation's group keys. */
export const groupAad = (aad: string) => aad.includes(':group:')
const conversationIn = (aad: string) => {
  const at = aad.indexOf(':group:')
  return at < 0 ? invalid() : text(aad.slice(at + 7), 256)
}
const names = (value: unknown) => Array.isArray(value) && value.length <= 10000 ? new Set(value.map(item => text(item, 256))) : invalid()
// The server's error codes reach the page (vault-process.mjs passes them on).
const serverCall = async <T>(run: () => Promise<T>) => {
  try {
    return await run()
  } catch (error) {
    if (error instanceof E2EERequestError)
      throw new Error(requestFailure(error.code))
    throw error
  }
}
const sendCopies = async (api: ReturnType<typeof createKeyAPI>, deviceID: string, conversationID: string, copies: GroupKeyWrap[]) => {
  // The server bounds one request; large groups go in slices.
  for (let index = 0; index < copies.length; index += 500)
    await api.groupAdd(deviceID, conversationID, copies.slice(index, index + 500))
}

/**
 * Group keys held in the vault: sealed for the page's storage and opened again as handles, and the
 * copies for other members, made here and sent to the chat server the app was built for.
 */
export function createGroups (host: Pick<VaultHost, 'keys' | 'subtle' | 'chatURL' | 'fetch'>, handles: Handles, sealing: Sealing, accounts: Accounts) {
  const { keys } = host
  const { handle, secretOf } = handles
  const sha256 = async (bytes: Uint8Array) => new Uint8Array(await host.subtle.digest('SHA-256', bytes as BufferSource))

  // The conversation each group key belongs to, as the vault learned it (opened from a copy for that
  // conversation, read from its sealed record, or made for it): a key is sealed again only under its
  // own conversation, so a member of one conversation never gets another's key.
  const conversationOf = new Map<string, string>()
  const bind = (key: Uint8Array, conversationID: string) => {
    const name = encodeHex(key)
    const known = conversationOf.get(name)
    if (known !== undefined && known !== conversationID)
      invalid()
    conversationOf.set(name, conversationID)
  }
  const heldFor = (value: unknown, conversationID: string) => {
    const key = secretOf(value)
    if (conversationOf.get(encodeHex(key)) !== conversationID)
      invalid()
    return key
  }
  // This account's own encryption keys (every AEK version of a loaded account).
  const ownKeys = new Map<string, Uint8Array[]>()
  const isOwnKey = async (recipient: Uint8Array) => {
    for (const record of accounts.records()) {
      const name = encodeHex(record.secrets)
      let publics = ownKeys.get(name)
      if (!publics) {
        publics = (await keys.accountPublic(record.secrets)).aeks.map(aek => aek.public)
        ownKeys.set(name, publics)
      }
      if (publics.some(own => sameBytes(own, recipient)))
        return true
    }
    return false
  }

  // Requests to the chat server, with the page's token for the account. The device the requests
  // name is the vault's record of it: the server refuses a token of another account for it.
  const chat = (userID: unknown, token: unknown) => {
    const account = accounts.active(userID)
    if (!account || !host.chatURL)
      invalid()
    const session = { userID: account.userID, chatToken: text(token, 8192) } as Session
    return { account, api: createKeyAPI({ session, baseURL: host.chatURL, current: () => true, fetch: host.fetch }) }
  }
  // Only members whose encryption key is signed by their account key, as the page checks too.
  const verified = async (members: MemberAccount[]) => {
    const out: MemberAccount[] = []
    for (const member of members)
      if (await keys.verifyAek(member.sskPublic, member.userID, member.aek.version, member.aek.public, member.aek.signature))
        out.push(member)
    return out
  }

  return {
    bind,
    heldFor,
    isOwnKey,
    sha256,

    // A conversation's group keys, `[version, handle]` pairs in and out: sealed here, held here.
    async seal (args: unknown[]) {
      const aad = text(args[2], 4096)
      if (!groupAad(aad) || !Array.isArray(args[3]) || args[3].length > 10000)
        invalid()
      const conversationID = conversationIn(aad)
      const entries = (args[3] as unknown[]).map(entry => {
        const [version, value] = Array.isArray(entry) ? entry : invalid()
        if (!Number.isSafeInteger(version) || version < 1)
          invalid()
        const key = secretOf(value)
        bind(key, conversationID)
        return [version, b64(key)]
      })
      const plain = new TextEncoder().encode(JSON.stringify(entries))
      try {
        return await sealing.seal(scopeOf(args[0]), args[1] === true, aad, plain)
      } finally {
        plain.fill(0)
      }
    },
    async open (args: unknown[]) {
      const aad = text(args[2], 4096)
      if (!groupAad(aad))
        invalid()
      const conversationID = conversationIn(aad)
      const plain = await sealing.open(scopeOf(args[0]), args[1] === true, aad, bytesOf(args[3], 12), bytesOf(args[4]))
      try {
        const value = JSON.parse(new TextDecoder().decode(plain))
        const entries: [number, Uint8Array][] = []
        for (const [version, encoded] of Array.isArray(value) ? value : [])
          if (Number.isSafeInteger(version) && version > 0) {
            const key = unb64(encoded, 32)
            bind(key, conversationID)
            entries.push([version, handle(key)])
          }
        return entries
      } finally {
        plain.fill(0)
      }
    },
    // A new version of a conversation's group key, sealed here to every member the chat server
    // lists and to the audit key, and stored there; the page gets its handle. `members` are the
    // members the page checked against recorded identities: the server's list must be the same.
    create: (args: unknown[]) => serverCall(async () => {
      const { account, api } = chat(args[0], args[1])
      const conversationID = text(args[2], 256)
      const reason = args[3] === 'remove' || args[3] === 'revoke' ? args[3] : 'create'
      const version = args[4]
      const checked = names(args[5])
      const current = await api.groupState(account.deviceID, conversationID)
      if (!current.auditKeyVersion || !current.auditPublic)
        throw new E2EERequestError(groupKeyCode.members)
      // The page read an older state: it reads again and retries, as after another member's version.
      if (version !== current.version + 1 || current.members.length !== checked.size || current.members.some(member => !checked.has(member.userID)))
        throw new E2EERequestError(groupKeyCode.conflict)
      const members = await verified(current.members)
      if (members.length !== current.members.length)
        throw new Error('Signature')
      const groupKey = await keys.generateKey()
      bind(groupKey, conversationID)
      const copies: GroupKeyWrap[] = []
      for (const member of members)
        copies.push({ conversationID, userID: member.userID, version, aekVersion: member.aek.version,
          wrap: await keys.wrapGroupKey(member.aek.public, conversationID, version, member.userID, member.aek.version, groupKey) })
      const auditWrap = await keys.wrapGroupKey(current.auditPublic, conversationID, version, 'audit', current.auditKeyVersion, groupKey)
      await api.groupPut({ deviceID: account.deviceID, conversationID, version, reason: version === 1 ? 'create' : reason,
        auditKeyVersion: current.auditKeyVersion, auditWrap, keyCommitment: await groupKeyCommitment(sha256, groupKey), copies })
      return handle(groupKey)
    }),
    // Copies of the versions the page holds (`[version, handle]`) for members of the conversation
    // the chat server lists as having none, among `members` (checked by the page as above).
    share: (args: unknown[]) => serverCall(async () => {
      const { account, api } = chat(args[0], args[1])
      const conversationID = text(args[2], 256)
      const checked = names(args[3])
      if (!Array.isArray(args[4]) || args[4].length > 10000)
        invalid()
      const versions = (args[4] as unknown[]).map(entry => {
        const [version, value] = Array.isArray(entry) ? entry : invalid()
        return Number.isSafeInteger(version) && version > 0 ? [version as number, heldFor(value, conversationID)] as const : invalid()
      })
      const current = await api.groupState(account.deviceID, conversationID)
      const missing = new Set(current.missing)
      const targets = (await verified(current.members)).filter(member => missing.has(member.userID) && checked.has(member.userID))
      const copies: GroupKeyWrap[] = []
      for (const member of targets)
        for (const [version, key] of versions)
          if (version <= current.version)
            copies.push({ conversationID, userID: member.userID, version, aekVersion: member.aek.version,
              wrap: await keys.wrapGroupKey(member.aek.public, conversationID, version, member.userID, member.aek.version, key) })
      await sendCopies(api, account.deviceID, conversationID, copies)
      return copies.length
    }),
  }
}
export type Groups = ReturnType<typeof createGroups>
