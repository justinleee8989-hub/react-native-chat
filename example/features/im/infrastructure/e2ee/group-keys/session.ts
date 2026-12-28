import { connectionStatus, isReachable } from '../../../application/connection-status'
import type { EncryptedAttachmentDescriptor, IMMessage } from '../../../domain/types.ts'
import { publishContactSecurity } from '../../../e2ee/contact-security.ts'
import { createPairingLifecycle, type PairingCallbacks } from '../../../e2ee/pairing-lifecycle.ts'
import { pairingResponse } from '../../../e2ee/pairing-wire.ts'
import { describeThisDevice } from '../../../shared/device-description'
import { diagnostic } from '../../../shared/diagnostics'
import { ProductError } from '../../../shared/product-error.ts'
import type { E2EETransport } from '../api-transport.ts'
import { pollPairingInbox, sendPairSignal } from '../pairing-api.ts'
import { createAccountKeys, type AccountStore, type StoredAccount } from './account-keys.ts'
import { createGroupKeyChat, type DeliverySDK, type OutboxStore } from './chat.ts'
import type { Digest, Sha256 } from './commitment.ts'
import { checkMemberIdentities, inspectContactSafety, type ContactSafetyAction, type ContactSafetyStore } from './contact-safety.ts'
import { createDeviceDirectory, type DirectoryStore } from './device-directory.ts'
import { createGroupKeys, type GroupKeyStore, type VaultGroups } from './group-keys.ts'
import { createKeyAPI, type ResetProof } from './key-api.ts'
import type { KeysPort } from './keys-port.ts'
import { createGroupKeyPairing } from './pairing.ts'
import { prepareReport, submitReport, type ReportDraft } from './report.ts'

export type EncryptionStatus =
  | { kind: 'enrollment', enrollment: 'active', deviceID: string }
  /** Another device made the account keys: pair with it, use the recovery code, or reset. */
  | { kind: 'enrollment', enrollment: 'restore', deviceID: string }
  /** The first device of the account: turning encryption on needs nothing from the user. */
  | { kind: 'enrollment', enrollment: 'new', deviceID: string }

export interface EncryptionDevice { deviceID: string, status: number, platform: string }

export interface KeyStores { account: AccountStore, groups: GroupKeyStore, outbox: OutboxStore, contacts: ContactSafetyStore, directory: DirectoryStore }

interface Options {
  /** The account transport; its current() turns false on sign-out. */
  auth: E2EETransport
  /** auth.current() and not leaving. */
  alive: () => boolean
  keys: KeysPort
  stores: Promise<KeyStores>
  platform: string
  /** A device ID chosen before setup finishes; the stored account keeps the one it was set up with. */
  draftDevice: string
  sdk: () => Promise<DeliverySDK>
  notification: string
  upload: (message: IMMessage) => Promise<EncryptedAttachmentDescriptor>
  sha256: Sha256
  sha512: Digest
  /** The desktop key vault's group-key copies (vault.ts); omitted where this device makes them. */
  vaultGroups?: VaultGroups
}

/** One signed-in account on group keys (design 2026-12-02), shared by Web and native. */
export function createGroupKeySession ({ auth, alive, keys, stores, platform, draftDevice, sdk, notification, upload, sha256, sha512, vaultGroups }: Options) {
  const self = auth.session.userID
  const api = createKeyAPI(auth)
  // Offline (the IM connection is down) the devices last read are used without asking the server.
  const directory = createDeviceDirectory(api, keys, {
    store: () => stores.then(store => store.directory),
    offline: () => !isReachable(connectionStatus()),
  })
  const accountKeys = stores.then(store => createAccountKeys({ keys, api, store: store.account, userID: self, platform }))
  const local = async (): Promise<StoredAccount> => {
    const account = await (await accountKeys).read()
    if (account?.phase !== 'active')
      throw new ProductError('e2ee.deviceSetupRequired')
    return account
  }
  const groupKeys = stores.then(store => createGroupKeys({ keys, api, directory, store: store.groups, account: local,
    refreshAccount: async () => (await accountKeys).refresh(),
    sha256,
    vaultGroups,
    // A member's changed account key shows in their chat (ContactIdentityNotice); a contact the
    // user had verified gets no group key until the user looks at the safety number again.
    beforeSeal: async members => {
      const changes = await checkMemberIdentities(store.contacts, self, members)
      for (const change of changes)
        publishContactSecurity(auth, change.userID, true, change.verified)
      if (changes.some(change => change.verified))
        throw new ProductError('e2ee.verifiedContactChanged')
    } }))
  const chat = createGroupKeyChat({ self, current: alive, keys: () => groupKeys, outbox: {
    put: async (...args) => (await stores).outbox.put(...args),
    remove: async (...args) => (await stores).outbox.remove(...args),
    list: async (...args) => (await stores).outbox.list(...args),
  }, sdk, notification, upload })
  const check = () => {
    if (!alive())
      throw new Error('The signed-in account changed')
  }
  // A new device reads every conversation it can: fetch all copies in the background.
  let fetching: Promise<void> | undefined
  const fetchAll = () => {
    fetching ??= groupKeys.then(value => value.fetchAll()).catch(() => diagnostic('E2EEKeys', { phase: 'fetch-failed' })).finally(() => {
      fetching = undefined
    })
    return fetching
  }
  const reshare = async (account: StoredAccount) => (await groupKeys).reshareToSelf(account)
  const pairing = createGroupKeyPairing({ auth, keys, accountKeys: () => accountKeys, deviceID: draftDevice, onPaired: () => fetchAll() })

  const status = async (): Promise<EncryptionStatus> => {
    check()
    const keysOf = await accountKeys
    const account = await keysOf.read()
    if (account?.phase === 'active')
      return { kind: 'enrollment', enrollment: 'active', deviceID: account.deviceID }
    // A first-device setup that stopped half way finishes on enable(): it owns the remote record.
    // A reset that stopped half way: the user finishes it (or restores) from the same screen.
    if (account)
      return { kind: 'enrollment', enrollment: account.phase === 'pending' ? 'new' : 'restore', deviceID: account.deviceID }
    const remote = await keysOf.remoteExists()
    check()
    return { kind: 'enrollment', enrollment: remote ? 'restore' : 'new', deviceID: draftDevice }
  }
  const actions = {
    status,
    /** The first device turns encryption on by itself; its recovery code stays on this device. */
    async enable () {
      check()
      const keysOf = await accountKeys
      await keysOf.enable((await keysOf.read())?.deviceID ?? draftDevice)
      void fetchAll()
      return status()
    },
    async restore (code: Uint8Array) {
      check()
      await (await accountKeys).restore(draftDevice, new TextDecoder().decode(code))
      await fetchAll()
      return status()
    },
    /** Recovery code and every device lost: replace the account keys after a code sent to the
     * account's own email (design §12.2). The new recovery code is on this device afterwards. */
    async reset (proof: ResetProof) {
      check()
      const keysOf = await accountKeys
      const stored = await keysOf.read()
      await keysOf.reset(stored?.phase === 'reset' ? stored.deviceID : draftDevice, proof)
      directory.forget(self)
      void fetchAll()
      return status()
    },
    async recoveryCode () {
      const code = (await local()).recoveryCode
      return keys.revealRecoveryCode ? keys.revealRecoveryCode(code) : code
    },
    async devices (): Promise<{ devices: EncryptionDevice[], revoked: Set<string> }> {
      const list = await directory.devices(self)
      return {
        devices: list.map(device => ({ deviceID: device.deviceID, status: device.active ? 1 : 2, platform: device.platform })),
        revoked: new Set(list.filter(device => !device.active).map(device => device.deviceID)),
      }
    },
    /** Revoke another device and move the account to a new key at once. */
    async revoke (deviceID: string) {
      check()
      await (await accountKeys).revoke(deviceID, reshare)
      directory.forget(self)
    },
    /** A revocation that stopped before the new account key reached the server. */
    async resumeRotation () {
      await (await accountKeys).resume(reshare)
    },
    async deviceRevoked () {
      const account = await (await accountKeys).read()
      if (account?.phase !== 'active')
        return false
      directory.forget(self)
      const own = (await directory.devices(self)).find(device => device.deviceID === account.deviceID)
      return !!own && !own.active
    },
    /**
     * Approves this sign-in with this device's own keys: an account with encryption lets a new
     * sign-in reach nothing (IM token included) until a registered device of it signs the sign-in,
     * named by its chat token's SHA-256, with the device signing key. Done once the device is in,
     * by pairing, the recovery code, a reset, or keys it still holds (2026-12-26).
     */
    async approveSignIn () {
      check()
      const account = await local()
      const token = auth.session.chatToken
      if (!token)
        throw new Error('The signed-in account changed')
      const tokenHash = await sha256(new TextEncoder().encode(token))
      const signature = await keys.signSessionApproval(account.signingSeed, self, account.deviceID, tokenHash)
      check()
      return api.sessionApprove(account.deviceID, signature)
    },
    /** A device removed from another one while it was signed out still holds its old keys here:
     * they are dropped, so it signs in as a new device of the account. Whether it was. */
    async forgetIfRevoked () {
      check()
      if (!await actions.deviceRevoked())
        return false
      check()
      await (await accountKeys).forget()
      directory.forget(self)
      return true
    },
    /** The safety number with a contact, from both account signing keys; `current` guards the page that asked. */
    async contactSafety (peer: string, current: () => boolean, action?: ContactSafetyAction) {
      await local()
      const state = await inspectContactSafety(api, (await stores).contacts, { sha256, sha512 }, self, peer, action)
      if (!alive() || !current())
        throw new Error('The signed-in account changed')
      publishContactSecurity(auth, peer, state.changed, state.previouslyVerified)
      return state
    },
    /** Approve a new device of this account: it receives the account secrets (design §6.2). */
    async approvePairing (qr: string, foreground: () => boolean = () => true) {
      check()
      await pairing.approve(qr, () => alive() && foreground())
    },
    async synchronizeGroups () {
      await fetchAll()
    },
    /** The sealed message and what this device reads from it, for the reporter to confirm. */
    async reportDraft (conversationID: string, messageID: string, current: () => boolean = () => true) {
      await local()
      return prepareReport({ self, sdk, receive: (message, id) => chat.receive(message, id) }, conversationID, messageID, () => alive() && current())
    },
    async report (draft: ReportDraft, reason: string, current: () => boolean = () => true) {
      const account = await local()
      return submitReport({ ...auth, current: () => alive() && current() }, account.deviceID, draft, reason)
    },
    /** Forget this device's keys on this device (the server record stays for other devices). */
    async clearLocal () {
      await (await stores).account.clear()
    },
  }
  return {
    actions,
    chat,
    local,
    groupKeys,
    async session () {
      const account = await local()
      check()
      return {
        deviceID: account.deviceID,
        current: alive,
        /** The call key from the conversation's current group key version. */
        callKey: async (conversationID: string, callID: string) => (await groupKeys).callKey(conversationID, callID),
      }
    },
    /** This device waits for another device of the account to approve it. */
    pairingReceiver ({ inbox, ...options }: PairingCallbacks & {
      onCheckCode?: (code: string) => void
      /**
       * A device signing in waits for approval before it goes on OpenIM, so its replies come from
       * the chat server's pairing inbox (pollPairingInbox) as well. A device already on OpenIM
       * gets them as notices alone.
       */
      inbox?: boolean
    }) {
      return createPairingLifecycle({
        ...options,
        subscribe: listener => {
          const unsubscribe = options.subscribe(listener)
          if (!inbox)
            return unsubscribe

          const stop = pollPairingInbox(auth, draftDevice, listener)
          return () => {
            unsubscribe()
            stop()
          }
        },
        current: alive,
        parse: (notice, requestID) => pairingResponse(notice, self, draftDevice, requestID),
        handshake: {
          userID: self,
          deviceID: draftDevice,
          sha256,
          send: signal => sendPairSignal(auth, signal, signal.kind === 'offer' ? describeThisDevice() : undefined),
          onCheckCode: options.onCheckCode ?? (() => {}),
        },
        invalidateOnFinishError: true,
        create: () => pairing.receiver,
      })
    },
    dispose () {
      pairing.dispose()
    },
  }
}

/** What screens use, the same on Web and native. */
export interface EncryptionOwner {
  actions: ReturnType<typeof createGroupKeySession>['actions']
  session: ReturnType<typeof createGroupKeySession>['session']
  pairingReceiver: ReturnType<typeof createGroupKeySession>['pairingReceiver']
}
