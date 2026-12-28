import type { Session } from '../../../domain/types.ts'
import { decodeBytes, encodeBytes, encodeHex, sameBytes } from '../../../e2ee/binary.ts'
import { E2EERequestError } from '../api-transport.ts'
import type { StoredAccount } from '../group-keys/account-keys.ts'
import { groupKeyCommitment } from '../group-keys/commitment.ts'
import { createKeyAPI, groupKeyCode, type GroupKeyWrap, type MemberAccount } from '../group-keys/key-api.ts'
import type { KeysPort } from '../group-keys/keys-port.ts'

/**
 * The desktop key vault (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md): runs in its own Electron
 * utility process (desktop/e2ee/vault-process.mjs), never in the page. It holds the device root
 * keys, the account secrets, the device signing seed and the recovery code; the page gets opaque
 * handles in their place and asks the vault to use them. What would hand the account to someone
 * else (approving another device, approving a sign-in, revoking another device, showing the
 * recovery code) waits for the user to agree in a system dialog the page cannot draw.
 *
 * Group keys too (design §5.5, step 2): the page gets a handle for every key it opens or makes and
 * keeps them sealed through `groups.seal` / `groups.open`. A copy of a group key sealed to someone
 * else never reaches the page: the vault makes those copies itself (`groups.create`, `groups.share`)
 * for the members the chat server lists, and sends them to the chat server the app was built for,
 * where only that member can fetch theirs. The page may seal a held key only to this account's own
 * encryption key, under the conversation the key belongs to.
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
  /** The chat server the app was built for (stage.cjs, package.json ximChat): where group-key copies go. */
  chatURL?: string
}

/** Every request the page may make, as `method(args)`. */
export const vaultMethods = [
  'keys.generateKey', 'keys.generateSecret', 'keys.publicKey', 'keys.signingPublic', 'keys.signSessionApproval', 'keys.wrapGroupKey', 'keys.unwrapGroupKey',
  'keys.encryptMessage', 'keys.decryptMessage', 'keys.callKey', 'keys.accountPublic', 'keys.newAccount', 'keys.sealSecrets', 'keys.openSecrets',
  'keys.rotateAek', 'keys.signAek', 'keys.verifyAek', 'keys.certifyDevice', 'keys.verifyDevice', 'keys.signDeviceRevocation', 'keys.verifyDeviceRevocation',
  'keys.pairingBegin', 'keys.pairingInspect', 'keys.pairingApprove', 'keys.pairingFinish', 'keys.revealRecoveryCode', 'keys.groupKeyCommitment',
  'account.exists', 'account.read', 'account.write', 'account.clear', 'seal', 'open', 'groups.seal', 'groups.open', 'groups.create', 'groups.share', 'removeScope',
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

  // The recovery code that goes with account secrets, as the vault made, opened or stored them:
  // secrets are sealed (sealSecrets) and stored (account.write) only with their own code, so the
  // page cannot seal them under a code it chose and open them elsewhere.
  const codeOf = new Map<string, string>()
  const pair = (secrets: Uint8Array, code: string) => codeOf.set(encodeHex(secrets), code)
  const pairedCode = (secrets: Uint8Array, code: unknown) => {
    const resolved = resolveCode(code)
    if (typeof resolved !== 'string' || codeOf.get(encodeHex(secrets)) !== resolved)
      invalid()
    return resolved
  }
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
    for (const record of loaded.values()) {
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
  const groupAad = (aad: string) => aad.includes(':group:')
  const conversationIn = (aad: string) => {
    const at = aad.indexOf(':group:')
    return at < 0 ? invalid() : text(aad.slice(at + 7), 256)
  }

  // Requests to the chat server, with the page's token for the account. The device the requests
  // name is the vault's record of it: the server refuses a token of another account for it.
  const chatURL = host.chatURL
  const chat = (userID: unknown, token: unknown) => {
    const account = [...loaded.values()].find(record => record.userID === userID && record.phase === 'active')
    if (!account || !chatURL)
      invalid()
    const session = { userID: account.userID, chatToken: text(token, 8192) } as Session
    return { account, api: createKeyAPI({ session, baseURL: chatURL, current: () => true }) }
  }
  // Only members whose encryption key is signed by their account key, as the page checks too.
  const verified = async (members: MemberAccount[]) => {
    const out: MemberAccount[] = []
    for (const member of members)
      if (await keys.verifyAek(member.sskPublic, member.userID, member.aek.version, member.aek.public, member.aek.signature))
        out.push(member)
    return out
  }
  const names = (value: unknown) => Array.isArray(value) && value.length <= 10000 ? new Set(value.map(item => text(item, 256))) : invalid()
  // The server's error codes reach the page (vault-process.mjs passes `Request:<code>` on).
  const serverCall = async <T>(run: () => Promise<T>) => {
    try {
      return await run()
    } catch (error) {
      if (error instanceof E2EERequestError)
        throw new Error(`Request:${error.code}`)
      throw error
    }
  }
  const sendCopies = async (api: ReturnType<typeof createKeyAPI>, deviceID: string, conversationID: string, copies: GroupKeyWrap[]) => {
    // The server bounds one request; large groups go in slices.
    for (let index = 0; index < copies.length; index += 500)
      await api.groupAdd(deviceID, conversationID, copies.slice(index, index + 500))
  }
  const sha256 = async (bytes: Uint8Array) => new Uint8Array(await subtle.digest('SHA-256', bytes as BufferSource))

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
      pair(record.secrets, record.recoveryCode)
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
        pair(created.secrets, created.recoveryCode)
        return { recoveryCode: codeHandle(created.recoveryCode), secrets: handle(created.secrets), sealed: created.sealed }
      }
      case 'openSecrets': {
        const code = text(resolveCode(args[1]), 1024)
        const secrets = await keys.openSecrets(text(args[0]), code, bytesOf(args[2]))
        pair(secrets, code)
        return handle(secrets)
      }
      case 'rotateAek': {
        const previous = secretOf(args[0])
        const rotated = await keys.rotateAek(previous)
        const code = codeOf.get(encodeHex(previous))
        if (code !== undefined)
          pair(rotated, code)
        return handle(rotated)
      }
      case 'sealSecrets': {
        const secrets = secretOf(args[2])
        return keys.sealSecrets(text(args[0]), pairedCode(secrets, args[1]), secrets)
      }
      case 'unwrapGroupKey': {
        const conversationID = text(args[1], 256)
        const key = await keys.unwrapGroupKey(secretOf(args[0]), conversationID, args[2] as number, text(args[3]), args[4] as number, bytesOf(args[5], 64 * 1024))
        bind(key, conversationID)
        return handle(key)
      }
      case 'wrapGroupKey': {
        // A held key only to this account's own key (resharing after an AEK rotation), under its own
        // conversation; copies for others are made by groups.create / groups.share.
        const recipient = bytesOf(args[0], 32)
        const conversationID = text(args[1], 256)
        if (!isHandle(args[5]))
          return keys.wrapGroupKey(recipient, conversationID, args[2] as number, text(args[3]), args[4] as number, bytesOf(args[5], 32))
        const key = heldFor(args[5], conversationID)
        if (!await isOwnKey(recipient))
          invalid()
        return keys.wrapGroupKey(recipient, conversationID, args[2] as number, text(args[3]), args[4] as number, key)
      }
      case 'groupKeyCommitment':
        return groupKeyCommitment(sha256, isHandle(args[0]) ? resolve(args[0]) as Uint8Array : bytesOf(args[0], 32))
      case 'encryptMessage':
      case 'decryptMessage':
      case 'callKey': {
        const method = keys[name] as (...values: unknown[]) => Promise<unknown>
        return method(...args.map(value => resolve(value)))
      }
      case 'pairingBegin': {
        const begun = await keys.pairingBegin(args[0] as never, text(args[1]), secretOf(args[2]), args[3] as number)
        return { ...begun, pairingSecret: handle(begun.pairingSecret) }
      }
      case 'pairingFinish': {
        const finished = await keys.pairingFinish(args[0] as never, text(args[1], 64 * 1024), secretOf(args[2]), bytesOf(args[3]))
        pair(finished.secrets, finished.recoveryCode)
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
            recoveryCode: '', secrets: secretOf(value.secrets), signingSeed: secretOf(value.signingSeed),
            encryptionPublic: bytesOf(value.encryptionPublic, 32).slice(), issuedAt: typeof value.issuedAt === 'number' ? value.issuedAt : invalid(),
          }
          // Only the secrets' own code: one the page made up would be what sealSecrets seals them under.
          record.recoveryCode = text(pairedCode(record.secrets, value.recoveryCode), 1024)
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
          if (aad.endsWith(':account') || groupAad(aad))
            invalid()
          return seal(scopeOf(args[0]), args[1] === true, aad, bytesOf(args[3]))
        }
        case 'open': {
          const aad = text(args[2], 4096)
          if (aad.endsWith(':account') || groupAad(aad))
            invalid()
          return open(scopeOf(args[0]), args[1] === true, aad, bytesOf(args[3], 12), bytesOf(args[4]))
        }
        // A conversation's group keys, `[version, handle]` pairs in and out: sealed here, held here.
        case 'groups.seal': {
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
            return await seal(scopeOf(args[0]), args[1] === true, aad, plain)
          } finally {
            plain.fill(0)
          }
        }
        case 'groups.open': {
          const aad = text(args[2], 4096)
          if (!groupAad(aad))
            invalid()
          const conversationID = conversationIn(aad)
          const plain = await open(scopeOf(args[0]), args[1] === true, aad, bytesOf(args[3], 12), bytesOf(args[4]))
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
        }
        // A new version of a conversation's group key, sealed here to every member the chat server
        // lists and to the audit key, and stored there; the page gets its handle. `members` are the
        // members the page checked against recorded identities: the server's list must be the same.
        case 'groups.create': return serverCall(async () => {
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
        })
        // Copies of the versions the page holds (`[version, handle]`) for members of the conversation
        // the chat server lists as having none, among `members` (checked by the page as above).
        case 'groups.share': return serverCall(async () => {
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
        })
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
