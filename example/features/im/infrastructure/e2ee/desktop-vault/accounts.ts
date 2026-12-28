import { encodeHex, sameBytes } from '../../../e2ee/binary.ts'
import type { StoredAccount } from '../group-keys/account-keys.ts'
import type { Handles } from './handles.ts'
import type { Sealing } from './sealing.ts'
import { b64, bytesOf, invalid, scopeOf, text, unb64 } from './values.ts'
import type { VaultHost } from './vault.ts'

interface Plain { userID: string, deviceID: string, phase: StoredAccount['phase'], recoveryCode: string, secrets: Uint8Array, signingSeed: Uint8Array, encryptionPublic: Uint8Array, issuedAt: number }

const phaseOf = (value: unknown): StoredAccount['phase'] => value === 'active' || value === 'reset' ? value : 'pending'

/** How the recovery code and the key fields of a record are read: from the vault's file, or from the page. */
interface Decoders {
  recoveryCode: (value: unknown) => string
  secrets: (value: unknown) => Uint8Array
  signingSeed: (value: unknown) => Uint8Array
  encryptionPublic: (value: unknown) => Uint8Array
}
const plainOf = (value: unknown, decode: Decoders): Plain => {
  const fields = (typeof value === 'object' && value !== null ? value : invalid()) as Partial<Record<keyof Plain, unknown>>
  return {
    userID: text(fields.userID), deviceID: text(fields.deviceID), phase: phaseOf(fields.phase),
    recoveryCode: decode.recoveryCode(fields.recoveryCode), secrets: decode.secrets(fields.secrets), signingSeed: decode.signingSeed(fields.signingSeed),
    encryptionPublic: decode.encryptionPublic(fields.encryptionPublic), issuedAt: typeof fields.issuedAt === 'number' ? fields.issuedAt : invalid(),
  }
}

/** The account records, kept in the vault's own files (never in the page's storage). */
export function createAccounts (host: Pick<VaultHost, 'files'>, handles: Handles, sealing: Sealing) {
  const loaded = new Map<string, Plain>()
  const fileOf = async (scope: string, account: string) =>
    encodeHex(await sealing.sha256(new TextEncoder().encode(`${scope}:${account}`))) + '.account'
  const readAccount = async (scope: string, account: string): Promise<Plain | undefined> => {
    const stored = await host.files.read(await fileOf(scope, account))
    if (!stored) {
      loaded.delete(account)
      return undefined
    }
    if (stored.byteLength < 13)
      invalid()
    const plain = await sealing.open(scope, true, `${account}:account`, stored.subarray(0, 12), stored.subarray(12))
    try {
      const record = plainOf(JSON.parse(new TextDecoder().decode(plain)), {
        recoveryCode: code => text(code), secrets: secrets => unb64(secrets),
        signingSeed: seed => unb64(seed, 32), encryptionPublic: key => unb64(key, 32),
      })
      loaded.set(account, record)
      handles.pair(record.secrets, record.recoveryCode)
      return record
    } finally {
      plain.fill(0)
    }
  }

  return {
    /** Every account this vault last read or wrote. */
    records: () => loaded.values(),
    /** The account whose secrets these are, as this vault last read or wrote it. */
    accountWith: (secret: Uint8Array) => [...loaded.values()].find(record => sameBytes(record.secrets, secret)),
    /** The signed-in account of this user, as this vault last read or wrote it. */
    active: (userID: unknown) => [...loaded.values()].find(record => record.userID === userID && record.phase === 'active'),

    async exists (args: unknown[]) {
      return (await host.files.read(await fileOf(scopeOf(args[0]), text(args[1])))) !== undefined
    },
    async read (args: unknown[]) {
      const record = await readAccount(scopeOf(args[0]), text(args[1]))
      return record && { ...record, recoveryCode: handles.codeHandle(record.recoveryCode), secrets: handles.handle(record.secrets),
        signingSeed: handles.handle(record.signingSeed), encryptionPublic: record.encryptionPublic.slice() } satisfies StoredAccount
    },
    async write (args: unknown[]) {
      const scope = scopeOf(args[0])
      const account = text(args[1])
      const value = args[2] as StoredAccount
      // A typed recovery code (restore) arrives in plain; one the vault made, as its handle.
      const record = plainOf(value, {
        recoveryCode: () => '', secrets: handles.secretOf, signingSeed: handles.secretOf,
        encryptionPublic: key => bytesOf(key, 32).slice(),
      })
      // Only the secrets' own code: one the page made up would be what sealSecrets seals them under.
      record.recoveryCode = text(handles.pairedCode(record.secrets, value.recoveryCode), 1024)
      const name = await fileOf(scope, account)
      const plain = new TextEncoder().encode(JSON.stringify({ ...record, secrets: b64(record.secrets), signingSeed: b64(record.signingSeed), encryptionPublic: b64(record.encryptionPublic) }))
      try {
        const sealed = await sealing.seal(scope, (await host.files.read(name)) !== undefined, `${account}:account`, plain)
        const file = new Uint8Array(12 + sealed.data.byteLength)
        file.set(sealed.iv)
        file.set(sealed.data, 12)
        await host.files.write(name, file)
      } finally {
        plain.fill(0)
      }
      loaded.set(account, record)
    },
    async clear (args: unknown[]) {
      const account = text(args[1])
      await host.files.remove(await fileOf(scopeOf(args[0]), account))
      loaded.delete(account)
    },
  }
}
export type Accounts = ReturnType<typeof createAccounts>
