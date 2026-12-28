import { decodeBytes, encodeBytes, encodeHex, sameBytes } from '../../../e2ee/binary.ts'
import type { StoredAccount } from '../group-keys/account-keys.ts'
import type { KeysPort } from '../group-keys/keys-port.ts'

/**
 * The desktop key vault (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md): runs in its own Electron
 * utility process (desktop/e2ee/vault-process.mjs), never in the page. It holds the device root
 * keys, the account secrets, the device signing seed and the recovery code; the page gets opaque
 * handles in their place and asks the vault to use them. What would hand the account to someone
 * else (approving another device, approving a sign-in, revoking another device, showing the
 * recovery code) waits for the user to agree in a system dialog the page cannot draw.
 */

/** What the user is asked; the text is the main process's, from these facts alone. */
export type VaultConfirmation =
  | { kind: 'pairing', device: string }
  | { kind: 'signIn' }
  | { kind: 'recoveryCode' }
  | { kind: 'revokeDevice', device: string }

export interface VaultFiles {
  read: (name: string) => Promise<Uint8Array | undefined>
  write: (name: string, bytes: Uint8Array) => Promise<void>
  remove: (name: string) => Promise<void>
}

export interface VaultHost {
  keys: KeysPort
  /** The Keychain-wrapped root key of a scope (desktop/e2ee/keyring.cjs); `existingState` refuses a new one. */
  rootKey: (scope: string, existingState: boolean) => Promise<Uint8Array>
  removeRootKey: (scope: string) => Promise<void>
  files: VaultFiles
  confirm: (request: VaultConfirmation) => Promise<boolean>
  subtle: SubtleCrypto
  random: (length: number) => Uint8Array
}

/** Every request the page may make, as `method(args)`. */
export const vaultMethods = [
  'keys.generateKey', 'keys.generateSecret', 'keys.publicKey', 'keys.signingPublic', 'keys.signSessionApproval', 'keys.wrapGroupKey', 'keys.unwrapGroupKey',
  'keys.encryptMessage', 'keys.decryptMessage', 'keys.callKey', 'keys.accountPublic', 'keys.newAccount', 'keys.sealSecrets', 'keys.openSecrets',
  'keys.rotateAek', 'keys.signAek', 'keys.verifyAek', 'keys.certifyDevice', 'keys.verifyDevice', 'keys.signDeviceRevocation', 'keys.verifyDeviceRevocation',
  'keys.pairingBegin', 'keys.pairingInspect', 'keys.pairingApprove', 'keys.pairingFinish', 'keys.revealRecoveryCode',
  'account.exists', 'account.read', 'account.write', 'account.clear', 'seal', 'open', 'removeScope',
] as const
export type VaultMethod = typeof vaultMethods[number]

/** The user said no in the system dialog. */
export const declined = 'Declined'

const handleSize = 24
const handleTag = [0x58, 0x49, 0x4d, 0x56] // "XIMV"
const codeTag = 'xim-vault:'
const maximumValue = 8 * 1024 * 1024
const scopePattern = /^[a-f0-9]{64}$/

function invalid (): never {
  throw new Error('Invalid')
}
const text = (value: unknown, max = 512) => typeof value === 'string' && value.length <= max ? value : invalid()
const scopeOf = (value: unknown) => typeof value === 'string' && scopePattern.test(value) ? value : invalid()
const bytesOf = (value: unknown, max = maximumValue) => value instanceof Uint8Array && value.byteLength <= max ? value : invalid()
const b64 = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)
const unb64 = (value: unknown, max = 64 * 1024) => new Uint8Array(decodeBytes(value, undefined, max))

export function createVault (host: VaultHost) {
  const { keys, subtle } = host
  // Handle → secret, and back, so one secret keeps one handle while the vault runs.
  const secrets = new Map<string, Uint8Array>()
  const secretHandles = new Map<string, Uint8Array>()
  const codes = new Map<string, string>()
  const codeHandles = new Map<string, string>()
  const handle = (secret: Uint8Array) => {
    const known = secretHandles.get(encodeHex(secret))
    if (known)
      return known.slice()
    const value = new Uint8Array(handleSize)
    value.set(handleTag)
    value.set(host.random(handleSize - handleTag.length), handleTag.length)
    secrets.set(encodeHex(value), secret.slice())
    secretHandles.set(encodeHex(secret), value)
    return value.slice()
  }
  const codeHandle = (code: string) => {
    const known = codeHandles.get(code)
    if (known)
      return known
    const value = codeTag + encodeHex(host.random(20))
    codes.set(value, code)
    codeHandles.set(code, value)
    return value
  }
  const isHandle = (value: unknown): value is Uint8Array => value instanceof Uint8Array && value.byteLength === handleSize
    && handleTag.every((byte, index) => value[index] === byte)
  /** A handle's secret; anything else is the page's own bytes, passed on as they are. */
  const resolve = (value: unknown) => {
    if (!isHandle(value))
      return value
    return secrets.get(encodeHex(value))?.slice() ?? invalid()
  }
  const resolveCode = (value: unknown) => {
    if (typeof value === 'string' && value.startsWith(codeTag))
      return codes.get(value) ?? invalid()
    return value
  }
  /** Only a handle: the page never held these bytes, so it cannot pass them in plain. */
  const secretOf = (value: unknown) => isHandle(value) ? resolve(value) as Uint8Array : invalid()

  // Root keys, imported once and never exported again.
  const rootKeys = new Map<string, Promise<CryptoKey>>()
  const rootKey = (scope: string, existingState: boolean) => {
    let key = rootKeys.get(scope)
    if (!key) {
      key = host.rootKey(scope, existingState).then(async raw => {
        try {
          return await subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
        } finally {
          raw.fill(0)
        }
      })
      rootKeys.set(scope, key)
      key.catch(() => rootKeys.delete(scope))
    }
    return key
  }
  const seal = async (scope: string, existingState: boolean, aad: string, plain: Uint8Array) => {
    const iv = host.random(12)
    const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(aad) }, await rootKey(scope, existingState), plain as BufferSource))
    return { iv, data }
  }
  const open = async (scope: string, existingState: boolean, aad: string, iv: Uint8Array, data: Uint8Array) =>
    new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(aad) }, await rootKey(scope, existingState), data as BufferSource))

  // The account records, kept in the vault's own files (never in the page's storage).
  interface Plain { userID: string, deviceID: string, phase: StoredAccount['phase'], recoveryCode: string, secrets: Uint8Array, signingSeed: Uint8Array, encryptionPublic: Uint8Array, issuedAt: number }
  const loaded = new Map<string, Plain>()
  const fileOf = async (scope: string, account: string) =>
    encodeHex(await subtle.digest('SHA-256', new TextEncoder().encode(`${scope}:${account}`) as BufferSource)) + '.account'
  const readAccount = async (scope: string, account: string): Promise<Plain | undefined> => {
    const stored = await host.files.read(await fileOf(scope, account))
    if (!stored) {
      loaded.delete(account)
      return undefined
    }
    if (stored.byteLength < 13)
      invalid()
    const plain = await open(scope, true, `${account}:account`, stored.subarray(0, 12), stored.subarray(12))
    try {
      const value = JSON.parse(new TextDecoder().decode(plain))
      const record: Plain = {
        userID: text(value.userID), deviceID: text(value.deviceID), phase: value.phase === 'active' || value.phase === 'reset' ? value.phase : 'pending',
        recoveryCode: text(value.recoveryCode), secrets: unb64(value.secrets), signingSeed: unb64(value.signingSeed, 32),
        encryptionPublic: unb64(value.encryptionPublic, 32), issuedAt: typeof value.issuedAt === 'number' ? value.issuedAt : invalid(),
      }
      loaded.set(account, record)
      return record
    } finally {
      plain.fill(0)
    }
  }
  /** The account whose secrets these are, as this vault last read or wrote it. */
  const accountWith = (secret: Uint8Array) => [...loaded.values()].find(record => sameBytes(record.secrets, secret))

  const keyCall = async (name: string, args: unknown[]): Promise<unknown> => {
    switch (name) {
      case 'generateSecret':
        return handle(await keys.generateSecret())
      case 'newAccount': {
        const created = await keys.newAccount(text(args[0]), args[1] as number)
        return { recoveryCode: codeHandle(created.recoveryCode), secrets: handle(created.secrets), sealed: created.sealed }
      }
      case 'openSecrets':
        return handle(await keys.openSecrets(text(args[0]), text(resolveCode(args[1]), 1024), bytesOf(args[2])))
      case 'rotateAek':
        return handle(await keys.rotateAek(secretOf(args[0])))
      case 'pairingBegin': {
        const begun = await keys.pairingBegin(args[0] as never, text(args[1]), secretOf(args[2]), args[3] as number)
        return { ...begun, pairingSecret: handle(begun.pairingSecret) }
      }
      case 'pairingFinish': {
        const finished = await keys.pairingFinish(args[0] as never, text(args[1], 64 * 1024), secretOf(args[2]), bytesOf(args[3]))
        return { ...finished, secrets: handle(finished.secrets), recoveryCode: codeHandle(finished.recoveryCode) }
      }
      case 'pairingApprove': {
        const summary = await keys.pairingInspect(args[0] as never, text(args[1], 64 * 1024))
        if (!await host.confirm({ kind: 'pairing', device: summary.device }))
          throw new Error(declined)
        return keys.pairingApprove(args[0] as never, text(args[1], 64 * 1024), text(args[2]), secretOf(args[3]), text(resolveCode(args[4]), 1024))
      }
      case 'signSessionApproval': {
        if (!await host.confirm({ kind: 'signIn' }))
          throw new Error(declined)
        return keys.signSessionApproval(secretOf(args[0]), text(args[1]), text(args[2]), bytesOf(args[3], 64))
      }
      case 'signDeviceRevocation': {
        const secret = secretOf(args[0])
        const device = text(args[2])
        // Revoking itself (signing out) asks nothing; another device is the user's to remove.
        if (accountWith(secret)?.deviceID !== device && !await host.confirm({ kind: 'revokeDevice', device }))
          throw new Error(declined)
        return keys.signDeviceRevocation(secret, text(args[1]), device, args[3] as number)
      }
      case 'certifyDevice': {
        // Only this device's own key, as its account record holds it: anything else would let the
        // page certify a stranger's device into the account.
        const secret = secretOf(args[0])
        const record = accountWith(secret)
        const device = text(args[2])
        const dskPublic = bytesOf(args[3], 32)
        const encryptionPublic = bytesOf(args[4], 32)
        if (!record || record.deviceID !== device || !sameBytes(encryptionPublic, record.encryptionPublic)
          || !sameBytes(dskPublic, await keys.signingPublic(record.signingSeed)))
          invalid()
        return keys.certifyDevice(secret, text(args[1]), device, dskPublic, encryptionPublic, args[5] as number)
      }
      case 'revealRecoveryCode': {
        const code = resolveCode(args[0])
        if (typeof code !== 'string' || code === args[0])
          invalid()
        if (!await host.confirm({ kind: 'recoveryCode' }))
          throw new Error(declined)
        return code
      }
      default: {
        if (!vaultMethods.includes(`keys.${name}` as VaultMethod))
          invalid()
        const method = keys[name as keyof KeysPort] as (...values: unknown[]) => Promise<unknown>
        return method(...args.map(value => resolveCode(resolve(value))))
      }
    }
  }

  return {
    async call (method: string, args: unknown): Promise<unknown> {
      if (!vaultMethods.includes(method as VaultMethod) || !Array.isArray(args) || args.length > 10)
        invalid()
      if (method.startsWith('keys.'))
        return keyCall(method.slice(5), args)
      switch (method as VaultMethod) {
        case 'account.exists':
          return (await host.files.read(await fileOf(scopeOf(args[0]), text(args[1])))) !== undefined
        case 'account.read': {
          const record = await readAccount(scopeOf(args[0]), text(args[1]))
          return record && { ...record, recoveryCode: codeHandle(record.recoveryCode), secrets: handle(record.secrets), signingSeed: handle(record.signingSeed),
            encryptionPublic: record.encryptionPublic.slice() } satisfies StoredAccount
        }
        case 'account.write': {
          const scope = scopeOf(args[0])
          const account = text(args[1])
          const value = args[2] as StoredAccount
          // A typed recovery code (restore) arrives in plain; one the vault made, as its handle.
          const record: Plain = {
            userID: text(value?.userID), deviceID: text(value.deviceID), phase: value.phase === 'active' || value.phase === 'reset' ? value.phase : 'pending',
            recoveryCode: text(resolveCode(value.recoveryCode), 1024), secrets: secretOf(value.secrets), signingSeed: secretOf(value.signingSeed),
            encryptionPublic: bytesOf(value.encryptionPublic, 32).slice(), issuedAt: typeof value.issuedAt === 'number' ? value.issuedAt : invalid(),
          }
          const name = await fileOf(scope, account)
          const plain = new TextEncoder().encode(JSON.stringify({ ...record, secrets: b64(record.secrets), signingSeed: b64(record.signingSeed), encryptionPublic: b64(record.encryptionPublic) }))
          try {
            const sealed = await seal(scope, (await host.files.read(name)) !== undefined, `${account}:account`, plain)
            const file = new Uint8Array(12 + sealed.data.byteLength)
            file.set(sealed.iv)
            file.set(sealed.data, 12)
            await host.files.write(name, file)
          } finally {
            plain.fill(0)
          }
          loaded.set(account, record)
          return undefined
        }
        case 'account.clear': {
          const account = text(args[1])
          await host.files.remove(await fileOf(scopeOf(args[0]), account))
          loaded.delete(account)
          return undefined
        }
        case 'seal': {
          const aad = text(args[2], 4096)
          // The account record is the vault's alone.
          if (aad.endsWith(':account'))
            invalid()
          return seal(scopeOf(args[0]), args[1] === true, aad, bytesOf(args[3]))
        }
        case 'open': {
          const aad = text(args[2], 4096)
          if (aad.endsWith(':account'))
            invalid()
          return open(scopeOf(args[0]), args[1] === true, aad, bytesOf(args[3], 12), bytesOf(args[4]))
        }
        case 'removeScope': {
          const scope = scopeOf(args[0])
          rootKeys.delete(scope)
          await host.removeRootKey(scope)
          return undefined
        }
      }
      return invalid()
    },
  }
}
export type Vault = ReturnType<typeof createVault>
