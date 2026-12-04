import { ProductError } from '../../../shared/product-error.ts'
import type { LocalAccount } from './group-keys.ts'
import type { KeyAPI, ResetProof } from './key-api.ts'
import type { KeysPort } from './keys-port.ts'

/** What this device keeps for its account, encrypted at rest by the platform. `pending` (first
 * device) and `reset` (replacing lost account keys) are written before the first server call, so
 * a retry reuses the same keys instead of locking the account out with a signing key nobody holds. */
export interface StoredAccount extends LocalAccount {
  phase: 'pending' | 'reset' | 'active'
  recoveryCode: string
  /** The device's certificate key pair (the paired device's is the one-time pairing key). */
  encryptionPublic: Uint8Array
  issuedAt: number
}

export interface AccountStore {
  read: () => Promise<StoredAccount | undefined>
  write: (account: StoredAccount) => Promise<void>
  clear: () => Promise<void>
}

interface Options {
  keys: KeysPort
  api: KeyAPI
  store: AccountStore
  userID: string
  platform: string
  now?: () => number
}

const currentVersion = (aeks: { version: number }[]) => aeks[aeks.length - 1]?.version ?? 0
const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((value, index) => value === b[index])

/** First device, recovery code, revocation, AEK rotation and account reset (design §6.1, §6.3,
 * §6.9, §12.1, §12.2). */
export function createAccountKeys ({ keys, api, store, userID, platform, now = () => Date.now() }: Options) {
  const register = async (account: StoredAccount) => {
    const dskPublic = await keys.signingPublic(account.signingSeed)
    const certificate = await keys.certifyDevice(account.secrets, userID, account.deviceID, dskPublic, account.encryptionPublic, account.issuedAt)
    await api.deviceRegister({ deviceID: account.deviceID, dskPublic, encryptionPublic: account.encryptionPublic, certificate, platform, issuedAt: account.issuedAt })
  }
  /** The account's public keys, current AEK and sealed secrets, as the server stores them. */
  const accountRecord = async (account: StoredAccount) => {
    const view = await keys.accountPublic(account.secrets)
    const current = view.aeks[view.aeks.length - 1]
    if (!current)
      throw new Error('The account has no encryption key')
    const sealed = await keys.sealSecrets(userID, account.recoveryCode, account.secrets)
    return { deviceID: account.deviceID, sskPublic: view.sskPublic, aek: { ...current, signature: await keys.signAek(account.secrets, userID) }, sealed }
  }
  const publishAEK = async (account: StoredAccount) => api.accountSet(await accountRecord(account))
  const activate = async (account: StoredAccount) => {
    const active = { ...account, phase: 'active' as const }
    await store.write(active)
    return active
  }
  const newDevice = async (deviceID: string, secrets: Uint8Array, recoveryCode: string): Promise<StoredAccount> => {
    const certificateKey = await keys.generateKey()
    return { userID, deviceID, secrets, recoveryCode, signingSeed: await keys.generateKey(), encryptionPublic: await keys.publicKey(certificateKey), issuedAt: now(), phase: 'pending' }
  }

  return {
    read: store.read,
    /** Drop this device's keys without telling the server: another device already revoked it. */
    forget: store.clear,
    /** Whether the account already has encryption keys on the server (another device made them). */
    async remoteExists () {
      return (await api.accountGet()) !== undefined
    },
    /** Another device rotated the AEK: reopen the secrets the server keeps with our recovery code. */
    async refresh () {
      const account = await store.read()
      if (account?.phase !== 'active')
        throw new Error('Encryption is not on for this device')
      const remote = await api.accountGet()
      const local = await keys.accountPublic(account.secrets)
      if (!remote || (remote.aeks[remote.aeks.length - 1]?.version ?? 0) <= (local.aeks[local.aeks.length - 1]?.version ?? 0))
        return account
      const updated = { ...account, secrets: await keys.openSecrets(userID, account.recoveryCode, remote.sealed) }
      await store.write(updated)
      return updated
    },
    /** A rotation interrupted after it was saved here but before the server took it. */
    async resume (reshare: (account: StoredAccount) => Promise<void>) {
      const account = await store.read()
      if (account?.phase !== 'active')
        return
      const remote = await api.accountGet()
      const local = await keys.accountPublic(account.secrets)
      const localVersion = local.aeks[local.aeks.length - 1]?.version ?? 0
      const remoteVersion = remote?.aeks[remote.aeks.length - 1]?.version ?? 0
      if (remote && localVersion === remoteVersion + 1) {
        await publishAEK(account)
        await reshare(account)
      }
    },
    /** The first device of the account: new account keys and a recovery code. */
    async enable (deviceID: string) {
      let account = await store.read()
      if (account?.phase === 'active')
        return account
      if (!account || account.phase !== 'pending' || account.deviceID !== deviceID) {
        const created = await keys.newAccount(userID, 1)
        account = await newDevice(deviceID, created.secrets, created.recoveryCode)
        await store.write(account)
      }
      await publishAEK(account)
      await register(account)
      return activate(account)
    },
    /** No other device left: open the account secrets the server keeps with the recovery code. */
    async restore (deviceID: string, recoveryCode: string) {
      const remote = await api.accountGet()
      if (!remote)
        throw new Error('This account has not turned encryption on')
      // The sealed secrets open only with the right code: anything else is a mistyped code.
      const secrets = await keys.openSecrets(userID, recoveryCode.trim(), remote.sealed).catch(() => {
        throw new ProductError('e2ee.recoveryCodeWrong')
      })
      const account = await newDevice(deviceID, secrets, recoveryCode.trim())
      await store.write(account)
      await register(account)
      return activate(account)
    },
    /** The recovery code and every device are lost: new account keys replace the old ones after
     * a code sent to the account's own email or phone. Every earlier device is revoked; members
     * of this account's conversations give the new keys the earlier group keys when they are
     * online. A reset that stopped half way resumes with the same keys. */
    async reset (deviceID: string, proof: ResetProof) {
      const remote = await api.accountGet()
      if (!remote)
        throw new Error('This account has not turned encryption on')
      const remoteVersion = currentVersion(remote.aeks)
      let account = await store.read()
      const view = account?.phase === 'reset' ? await keys.accountPublic(account.secrets) : undefined
      const applied = !!view && sameBytes(view.sskPublic, remote.sskPublic)
      if (!account || !view || (!applied && currentVersion(view.aeks) !== remoteVersion + 1)) {
        const created = await keys.newAccount(userID, remoteVersion + 1)
        account = { ...await newDevice(deviceID, created.secrets, created.recoveryCode), phase: 'reset' }
        await store.write(account)
      }
      if (!applied)
        await api.accountReset({ ...await accountRecord(account), proof })
      await register(account)
      return activate(account)
    },
    /** A trusted device approved this one; it already certified our device key. */
    async paired (input: { deviceID: string, secrets: Uint8Array, recoveryCode: string, signingSeed: Uint8Array, encryptionPublic: Uint8Array, certificate: Uint8Array, issuedAt: number }) {
      const account: StoredAccount = { userID, deviceID: input.deviceID, secrets: input.secrets, recoveryCode: input.recoveryCode, signingSeed: input.signingSeed,
        encryptionPublic: input.encryptionPublic, issuedAt: input.issuedAt, phase: 'pending' }
      await store.write(account)
      const dskPublic = await keys.signingPublic(input.signingSeed)
      await api.deviceRegister({ deviceID: input.deviceID, dskPublic, encryptionPublic: input.encryptionPublic, certificate: input.certificate, platform, issuedAt: input.issuedAt })
      return activate(account)
    },
    /** Revoke another device, then move the account to a new AEK so that device cannot open
     * group keys made from now on. `reshare` seals the held group keys to the new AEK. */
    async revoke (targetDeviceID: string, reshare: (account: StoredAccount) => Promise<void>) {
      const account = await store.read()
      if (account?.phase !== 'active')
        throw new Error('Encryption is not on for this device')
      const createdAt = now()
      if (targetDeviceID !== account.deviceID) {
        const signature = await keys.signDeviceRevocation(account.secrets, userID, targetDeviceID, createdAt)
        await api.deviceRevoke({ deviceID: account.deviceID, targetDeviceID, signature, createdAt })
      }
      const rotated = { ...account, secrets: await keys.rotateAek(account.secrets) }
      await store.write(rotated)
      await publishAEK(rotated)
      await reshare(rotated)
      return rotated
    },
    /** Sign out this device: revoke itself; the account keys stay on the others. */
    async leave () {
      const account = await store.read()
      if (account?.phase === 'active') {
        const createdAt = now()
        const signature = await keys.signDeviceRevocation(account.secrets, userID, account.deviceID, createdAt)
        await api.deviceRevoke({ deviceID: account.deviceID, targetDeviceID: account.deviceID, signature, createdAt })
      }
      await store.clear()
    },
  }
}
export type AccountKeys = ReturnType<typeof createAccountKeys>
