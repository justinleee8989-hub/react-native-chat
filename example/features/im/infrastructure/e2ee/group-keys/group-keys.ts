import { sameBytesConstantTime } from '../../../e2ee/binary.ts'
import { E2EERequestError } from '../api-transport.ts'
import { commitsTo, groupKeyCommitment, type Sha256 } from './commitment.ts'
import type { DeviceDirectory } from './device-directory.ts'
import { readEnvelope, writeEnvelope, type Envelope } from './envelope.ts'
import { groupKeyCode, type GroupKeyCopy, type GroupKeyWrap, type GroupState, type KeyAPI, type MemberAccount } from './key-api.ts'
import { keyFailure, type KeysPort } from './keys-port.ts'

/** What this device holds for its account: the account secrets (SSK seed and every AEK
 * version) and its own device signing seed. */
export interface LocalAccount { userID: string, deviceID: string, secrets: Uint8Array, signingSeed: Uint8Array }

/** Opened group keys kept on this device, encrypted at rest by the platform. */
export interface GroupKeyStore {
  read: (conversationID: string) => Promise<Map<number, Uint8Array>>
  write: (conversationID: string, keys: Map<number, Uint8Array>) => Promise<void>
}

/** No copy of the version a message names reached this account (yet). */
export class MissingGroupKeyError extends Error {
  constructor () {
    super('The key for this message is not available yet')
  }
}
/** The message failed its signature or decryption check; retrying cannot help. */
export class UnverifiedMessageError extends Error {
  constructor () {
    super('This message could not be verified')
  }
}

export interface VaultGroups {
  /** A new version for `members` (checked by beforeSeal); its handle. */
  create: (conversationID: string, reason: 'create' | 'remove' | 'revoke', version: number, members: string[]) => Promise<Uint8Array>
  /** Copies of `versions` for those of `members` the server lists as missing. */
  share: (conversationID: string, members: string[], versions: [number, Uint8Array][]) => Promise<void>
}

interface Options {
  keys: KeysPort
  api: KeyAPI
  directory: DeviceDirectory
  store: GroupKeyStore
  account: () => Promise<LocalAccount>
  /** Another device moved the account to a newer AEK: reopen the account secrets. */
  refreshAccount?: () => Promise<LocalAccount>
  /** How long a group state read is reused for sending; notices clear it sooner. */
  stateTTL?: number
  /**
   * Called with the members a group key is about to be sealed to, before any copy is made: the
   * session checks their account signing keys against the recorded ones (`checkMemberIdentities`).
   * It may throw to stop the sealing.
   */
  beforeSeal?: (members: MemberAccount[]) => Promise<void>
  /** The platform's SHA-256, for key commitments (`commitment.ts`). */
  sha256: Sha256
  /**
   * The desktop key vault, which makes the copies of a group key for others and sends them to the
   * chat server itself (vault.ts `groups.create` / `groups.share`): the page holds only handles and
   * never a copy sealed to someone else. Elsewhere this device seals and sends them.
   */
  vaultGroups?: VaultGroups
  now?: () => number
}

const attempts = 3
const missingRetry = 10000

/** The group-key model (design §6): one key per conversation version, sealed to every member
 * account and the audit key. Sending reads the server state first so a member who left forces a
 * new version and a new member gets copies of every earlier one.
 */
// How long a conversation's key state is trusted without asking the server again: 60 s spares a
// round trip on most sends. A member change notice, a reconnect or a rekey drops it at once
// (`refresh`, `forgetStates`, rotate); only a notice lost while the connection stays up waits it out.
export function createGroupKeys ({ keys, api, directory, store, account, refreshAccount, stateTTL = 60000, now = () => Date.now(), beforeSeal = async () => {}, sha256, vaultGroups }: Options) {
  const opened = new Map<string, Map<number, Uint8Array>>()
  // The desktop vault checks commitments of the keys it holds; elsewhere the key is at hand.
  const commits = async (key: Uint8Array, expected: Uint8Array) => keys.groupKeyCommitment
    ? sameBytesConstantTime(await keys.groupKeyCommitment(key), expected)
    : commitsTo(sha256, key, expected)
  const loads = new Map<string, Promise<Map<number, Uint8Array>>>()
  const states = new Map<string, { state: GroupState, at: number }>()
  const queues = new Map<string, Promise<unknown>>()

  // One operation at a time per conversation, so a rekey and a send never race each other here.
  const serial = <T>(conversationID: string, work: () => Promise<T>): Promise<T> => {
    const previous = queues.get(conversationID) ?? Promise.resolve()
    const next = previous.catch(() => {}).then(work)
    // The caller sees a failure through `next`; the queue entry itself never rejects.
    const settled: Promise<void> = next.then(() => {}, () => {}).then(() => {
      if (queues.get(conversationID) === settled)
        queues.delete(conversationID)
    })
    queues.set(conversationID, settled)
    return next
  }

  const held = async (conversationID: string) => {
    let keys = opened.get(conversationID)
    if (keys)
      return keys
    let pending = loads.get(conversationID)
    if (!pending) {
      pending = store.read(conversationID).finally(() => loads.delete(conversationID))
      loads.set(conversationID, pending)
    }
    keys = opened.get(conversationID) ?? await pending
    opened.set(conversationID, keys)
    return keys
  }
  const remember = async (conversationID: string, added: Map<number, Uint8Array>) => {
    if (!added.size)
      return
    const keys = new Map(await held(conversationID))
    for (const [version, key] of added)
      keys.set(version, key)
    opened.set(conversationID, keys)
    await store.write(conversationID, keys)
  }

  /** Open copies addressed to this account; copies sealed to an AEK it no longer has are skipped. */
  const open = async (copies: GroupKeyCopy[]) => {
    let local = await account()
    let refreshed = !refreshAccount
    const byConversation = new Map<string, Map<number, Uint8Array>>()
    for (const copy of copies) {
      if (copy.userID !== local.userID)
        continue
      const have = opened.get(copy.conversationID)?.has(copy.version) || byConversation.get(copy.conversationID)?.has(copy.version)
      if (have)
        continue
      const unwrap = () => keys.unwrapGroupKey(local.secrets, copy.conversationID, copy.version, copy.userID, copy.aekVersion, copy.wrap)
      let key: Uint8Array | undefined
      try {
        key = await unwrap()
      } catch (error) {
        if (!keyFailure(error))
          throw error
        // Sealed to an AEK version this device has not seen: another device rotated it.
        if (!refreshed && refreshAccount) {
          refreshed = true
          local = await refreshAccount()
          key = await unwrap().catch(retry => {
            if (!keyFailure(retry))
              throw retry
            return undefined
          })
        }
        // A copy that still does not open stays unusable; the other copies still count.
      }
      // The version's commitment ties the key to the audit copy's: a copy holding another key, or
      // listed without the commitment, is as unusable as one that does not open.
      if (key && !await commits(key, copy.keyCommitment)) {
        key.fill(0)
        key = undefined
      }
      if (key) {
        const map = byConversation.get(copy.conversationID) ?? new Map<number, Uint8Array>()
        map.set(copy.version, key)
        byConversation.set(copy.conversationID, map)
      }
    }
    for (const [conversationID, added] of byConversation)
      await remember(conversationID, added)
    return byConversation
  }

  const fetchConversation = async (conversationID: string) => {
    const { deviceID } = await account()
    const { copies } = await api.groupList(deviceID, conversationID)
    await open(copies)
  }

  // The chat list decrypts every row's last message often; ask the server for a missing key at
  // most once per conversation and version in this window, and let notices or sends ask sooner.
  const fetched = new Map<string, number>()
  const keyFor = async (conversationID: string, version: number, force = false) => {
    const found = (await held(conversationID)).get(version)
    if (found)
      return found
    const attempt = `${conversationID}#${version}`
    const last = fetched.get(attempt)
    if (!force && last !== undefined && now() - last < missingRetry)
      throw new MissingGroupKeyError()
    fetched.set(attempt, now())
    await fetchConversation(conversationID)
    const loaded = (await held(conversationID)).get(version)
    if (!loaded)
      throw new MissingGroupKeyError()
    return loaded
  }

  const state = async (conversationID: string, fresh = false) => {
    const cached = states.get(conversationID)
    if (!fresh && cached && now() - cached.at < stateTTL)
      return cached.state
    const { deviceID } = await account()
    const value = await api.groupState(deviceID, conversationID)
    states.set(conversationID, { state: value, at: now() })
    return value
  }

  /** Members whose account key is signed by their own account signing key. */
  const verifiedMembers = async (members: MemberAccount[]) => {
    const out: MemberAccount[] = []
    for (const member of members)
      if (await keys.verifyAek(member.sskPublic, member.userID, member.aek.version, member.aek.public, member.aek.signature))
        out.push(member)
    return out
  }

  const create = async (conversationID: string, current: GroupState, reason: 'create' | 'remove') => {
    if (!current.auditKeyVersion || !current.auditPublic)
      throw new E2EERequestError(groupKeyCode.members)
    const version = current.version + 1
    const members = await verifiedMembers(current.members)
    if (members.length !== current.members.length)
      throw new Error('A member account key is not signed by its account')
    await beforeSeal(members)
    if (vaultGroups) {
      const made = await vaultGroups.create(conversationID, reason, version, members.map(member => member.userID))
      await remember(conversationID, new Map([[version, made]]))
      states.delete(conversationID)
      return version
    }
    const groupKey = await keys.generateKey()
    const copies: GroupKeyWrap[] = []
    for (const member of members)
      copies.push({ conversationID, userID: member.userID, version, aekVersion: member.aek.version,
        wrap: await keys.wrapGroupKey(member.aek.public, conversationID, version, member.userID, member.aek.version, groupKey) })
    const auditWrap = await keys.wrapGroupKey(current.auditPublic, conversationID, version, 'audit', current.auditKeyVersion, groupKey)
    const { deviceID } = await account()
    const keyCommitment = await groupKeyCommitment(sha256, groupKey)
    await api.groupPut({ deviceID, conversationID, version, reason: version === 1 ? 'create' : reason, auditKeyVersion: current.auditKeyVersion, auditWrap, keyCommitment, copies })
    await remember(conversationID, new Map([[version, groupKey]]))
    states.delete(conversationID)
    return version
  }

  /** Give members who have no usable copy every version this device holds. */
  const share = async (conversationID: string, current: GroupState) => {
    const missing = new Set(current.missing)
    const targets = (await verifiedMembers(current.members)).filter(member => missing.has(member.userID))
    if (!targets.length)
      return
    await beforeSeal(targets)
    await fetchConversation(conversationID)
    const versions = [...await held(conversationID)].filter(([version]) => version <= current.version)
    if (!versions.length)
      return
    if (vaultGroups) {
      await vaultGroups.share(conversationID, targets.map(member => member.userID), versions)
      states.delete(conversationID)
      return
    }
    const copies: GroupKeyWrap[] = []
    for (const member of targets)
      for (const [version, key] of versions)
        copies.push({ conversationID, userID: member.userID, version, aekVersion: member.aek.version,
          wrap: await keys.wrapGroupKey(member.aek.public, conversationID, version, member.userID, member.aek.version, key) })
    const { deviceID } = await account()
    // The server bounds one request; large groups go in slices.
    for (let index = 0; index < copies.length; index += 500)
      await api.groupAdd(deviceID, conversationID, copies.slice(index, index + 500))
    states.delete(conversationID)
  }

  /** A new version, unless another member made one first. */
  const createTolerating = async (conversationID: string, current: GroupState) => {
    try {
      await create(conversationID, current, 'remove')
    } catch (error) {
      if (!(error instanceof E2EERequestError && error.code === groupKeyCode.conflict))
        throw error
    }
  }

  const sharing = new Map<string, Promise<void>>()
  const shareInBackground = (conversationID: string, current: GroupState) => {
    if (sharing.has(conversationID))
      return
    const running = share(conversationID, current).catch(() => {}).finally(() => sharing.delete(conversationID))
    sharing.set(conversationID, running)
  }

  /** The version to encrypt with now: a first version, a new one after someone left, and
   * copies for new members are all handled here before the caller sends. */
  const prepare = (conversationID: string) => serial(conversationID, async () => {
    for (let attempt = 0; ; attempt++) 
      try {
        let current = await state(conversationID, attempt > 0)
        const rotating = current.version === 0 || current.rekey
        // Earlier versions go first: after a new version, a member whose account was reset no
        // longer shows as missing and would never get them. So when a new version follows, a
        // failure here stops this send (the user retries); otherwise copies for others never block
        // this message, and the next send or a member notice retries them.
        if (current.version && current.missing.length) 
          if (rotating)
            await share(conversationID, current)
          // Copies for members who lack one never hold this message up: they go on in the
          // background (one at a time per conversation), and a new member reads it once they land.
          else
            shareInBackground(conversationID, current)
        
        if (rotating) {
          await create(conversationID, current, 'remove')
          current = await state(conversationID, true)
          if (current.missing.length)
            await share(conversationID, current).catch(() => {})
        }
        return { version: current.version, key: await keyFor(conversationID, current.version, true) }
      } catch (error) {
        // Another member created this version first: read the state again and use theirs.
        if (attempt + 1 < attempts && error instanceof E2EERequestError && error.code === groupKeyCode.conflict) {
          states.delete(conversationID)
          continue
        }
        throw error
      }
    
  })

  return {
    prepare,
    /** Encrypt one message body for OpenIM's custom element. */
    async seal (conversationID: string, messageID: string, plaintext: Uint8Array) {
      const { version, key } = await prepare(conversationID)
      const local = await account()
      const sealed = await keys.encryptMessage(key, { conversation: conversationID, version, sender: local.userID, device: local.deviceID, messageID }, plaintext, local.signingSeed)
      return writeEnvelope({ ...sealed, conversationID, version, deviceID: local.deviceID })
    },
    /** Verify and decrypt a received body; `sentAt` is the server send time. */
    async open (input: { data: unknown, conversationID: string, senderID: string, messageID: string, sentAt: number }) {
      let envelope: Envelope
      try {
        envelope = readEnvelope(input.data)
      } catch {
        throw new UnverifiedMessageError()
      }
      if (envelope.conversationID !== input.conversationID)
        throw new UnverifiedMessageError()
      const key = await keyFor(input.conversationID, envelope.version)
      const signer = await directory.signer(input.senderID, envelope.deviceID, input.sentAt)
      if (!signer)
        throw new UnverifiedMessageError()
      try {
        return await keys.decryptMessage(key, { conversation: input.conversationID, version: envelope.version, sender: input.senderID, device: envelope.deviceID, messageID: input.messageID }, envelope, signer)
      } catch (error) {
        if (keyFailure(error))
          throw new UnverifiedMessageError()
        throw error
      }
    },
    /** After members joined: copies of every version for them, without a new version. */
    admit: (conversationID: string) => serial(conversationID, async () => {
      const current = await state(conversationID, true)
      if (current.version)
        await share(conversationID, current)
    }),
    /** The members changed: any member online makes a new version if someone left, and gives
     * members without a usable copy every earlier version (design §6.6). Copies are idempotent on
     * the server, so several members doing this at once is harmless. */
    reconcile: (conversationID: string) => serial(conversationID, async () => {
      let current = await state(conversationID, true)
      if (!current.version)
        return
      // Earlier versions before a new one, as in prepare.
      if (current.missing.length) {
        await share(conversationID, current)
        current = await state(conversationID, true)
      }
      if (current.rekey) {
        await createTolerating(conversationID, current)
        current = await state(conversationID, true)
      }
      if (current.missing.length)
        await share(conversationID, current)
    }),
    /** The connection was down, so member notices may have been missed: the next send reads
     * each conversation's state again instead of trusting a cached one. */
    forgetStates () {
      states.clear()
    },
    /** A notice said a version or copy is waiting; fetch it before it is needed. */
    async refresh (conversationID: string) {
      states.delete(conversationID)
      for (const attempt of fetched.keys())
        if (attempt.startsWith(`${conversationID}#`))
          fetched.delete(attempt)
      await fetchConversation(conversationID)
    },
    /** Every copy for this account, page by page (a new device, design §12.4). */
    async fetchAll (onPage?: (conversations: string[]) => void) {
      const { deviceID } = await account()
      let after = ''
      do {
        const page = await api.groupList(deviceID, '', after)
        const added = await open(page.copies)
        onPage?.([...added.keys()])
        after = page.next
      } while (after)
    },
    /** After this account moved to a new AEK: seal every group key it holds to the new AEK, so
     * its other devices and the server-side bookkeeping use the current version. Conversations
     * the account has left refuse new copies and are skipped. */
    async reshareToSelf (local: LocalAccount) {
      const view = await keys.accountPublic(local.secrets)
      const current = view.aeks[view.aeks.length - 1]
      if (!current)
        return
      const conversations = new Map<string, GroupKeyCopy[]>()
      let after = ''
      do {
        const page = await api.groupList(local.deviceID, '', after)
        await open(page.copies)
        for (const copy of page.copies)
          if (copy.aekVersion < current.version && !conversations.has(copy.conversationID))
            conversations.set(copy.conversationID, [])
        after = page.next
      } while (after)
      for (const conversationID of conversations.keys()) {
        const copies: GroupKeyWrap[] = []
        for (const [version, key] of await held(conversationID))
          copies.push({ conversationID, userID: local.userID, version, aekVersion: current.version,
            wrap: await keys.wrapGroupKey(current.public, conversationID, version, local.userID, current.version, key) })
        try {
          for (let index = 0; index < copies.length; index += 500)
            await api.groupAdd(local.deviceID, conversationID, copies.slice(index, index + 500))
        } catch (error) {
          if (!(error instanceof E2EERequestError && error.code === groupKeyCode.members))
            throw error
        }
        states.delete(conversationID)
      }
    },
    /** The caller picks the current version and sends it with the call; others pass it in. */
    async callKey (conversationID: string, call: string, version?: number) {
      const chosen = version === undefined ? await prepare(conversationID) : { version, key: await keyFor(conversationID, version) }
      return { version: chosen.version, key: await keys.callKey(chosen.key, conversationID, chosen.version, call) }
    },
    forget () {
      opened.clear()
      fetched.clear()
      states.clear()
      directory.forget()
    },
  }
}
export type GroupKeys = ReturnType<typeof createGroupKeys>
