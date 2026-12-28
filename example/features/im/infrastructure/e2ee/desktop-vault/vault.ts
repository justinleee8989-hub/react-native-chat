import { keyMethods, vaultOnlyMethods, type KeysPort } from '../group-keys/keys-port.ts'
import { createAccounts } from './accounts.ts'
import { createGroups, groupAad } from './groups.ts'
import { createHandles } from './handles.ts'
import { createKeyCalls } from './key-calls.ts'
import { createSealing } from './sealing.ts'
import { bytesOf, invalid, scopeOf, text } from './values.ts'

export { declined } from './errors.ts'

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
  /** How group-key copies reach chatURL; default fetch. */
  fetch?: typeof fetch
}

/** Every request the page may make, as `method(args)`. */
export const vaultMethods = [
  ...[...keyMethods, ...vaultOnlyMethods].map(method => `keys.${method}` as const),
  'account.exists', 'account.read', 'account.write', 'account.clear', 'seal', 'open', 'groups.seal', 'groups.open', 'groups.create', 'groups.share', 'removeScope',
] as const
export type VaultMethod = typeof vaultMethods[number]

export function createVault (host: VaultHost) {
  const handles = createHandles(host.random)
  const sealing = createSealing(host)
  const accounts = createAccounts(host, handles, sealing)
  const groups = createGroups(host, handles, sealing, accounts)
  const keyCall = createKeyCalls(host, handles, groups, accounts)
  // The account record and group keys are the vault's alone: plain seal / open never reach them.
  const plainAad = (value: unknown) => {
    const aad = text(value, 4096)
    return aad.endsWith(':account') || groupAad(aad) ? invalid() : aad
  }

  return {
    async call (method: string, args: unknown): Promise<unknown> {
      if (!vaultMethods.includes(method as VaultMethod) || !Array.isArray(args) || args.length > 10)
        invalid()
      if (method.startsWith('keys.'))
        return keyCall(method.slice(5), args)
      switch (method as VaultMethod) {
        case 'account.exists':
          return accounts.exists(args)
        case 'account.read':
          return accounts.read(args)
        case 'account.write':
          await accounts.write(args)
          return undefined
        case 'account.clear':
          await accounts.clear(args)
          return undefined
        case 'seal':
          return sealing.seal(scopeOf(args[0]), args[1] === true, plainAad(args[2]), bytesOf(args[3]))
        case 'open':
          return sealing.open(scopeOf(args[0]), args[1] === true, plainAad(args[2]), bytesOf(args[3], 12), bytesOf(args[4]))
        case 'groups.seal':
          return groups.seal(args)
        case 'groups.open':
          return groups.open(args)
        case 'groups.create':
          return groups.create(args)
        case 'groups.share':
          return groups.share(args)
        case 'removeScope':
          await sealing.removeScope(scopeOf(args[0]))
          return undefined
      }
      return invalid()
    },
  }
}
export type Vault = ReturnType<typeof createVault>
