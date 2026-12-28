import type { IMMessage } from '../../../domain/types.ts'
import { decodeBytes, encodeBytes, encodeHex } from '../../../e2ee/binary.ts'
import type { AccountStore, StoredAccount } from '../group-keys/account-keys.ts'
import type { OutboxStore } from '../group-keys/chat.ts'
import type { ContactSafetyStore } from '../group-keys/contact-safety.ts'
import { decodeDirectoryRecord, encodeDirectoryRecord, type DirectoryStore } from '../group-keys/device-directory.ts'
import type { GroupKeyStore } from '../group-keys/group-keys.ts'
import { deviceSealer, removeBrowserDeviceKey, type DeviceSealer } from './browser-keyring.ts'
import { callVault, desktopVault } from './desktop-vault-client.ts'
import { encryptionAccountScope } from './device-scope.ts'

/** The account secrets and opened group keys of this browser, in IndexedDB, each record
 * sealed with a non-extractable AES-GCM key bound to the account and the record's name. In the
 * desktop app the account record stays in the key vault and the other records are sealed there:
 * the page gets handles in place of the account secrets (desktop-vault-client.ts). */
const database = 'xim-e2ee-group-keys'
const accounts = 'accounts'
const groups = 'groups'
const outbox = 'outbox'
const contacts = 'contacts'
const maximumRecord = 4 * 1024 * 1024

function open (): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let abandoned = false
    const request = indexedDB.open(database, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(accounts)
      request.result.createObjectStore(groups)
      request.result.createObjectStore(outbox)
      request.result.createObjectStore(contacts)
    }
    request.onerror = () => reject(new Error('Could not open the encryption key store'))
    request.onblocked = () => {
      abandoned = true
      reject(new Error('The encryption key store is busy'))
    }
    request.onsuccess = () => {
      if (abandoned) {
        request.result.close()
        return
      }
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
  })
}

async function run<T> (store: string, mode: IDBTransactionMode, work: (objects: IDBObjectStore) => IDBRequest | undefined): Promise<T> {
  const db = await open()
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(store, mode)
      const request = work(transaction.objectStore(store))
      transaction.oncomplete = () => resolve(request?.result as T)
      transaction.onabort = () => reject(new Error('Could not use the encryption key store'))
    })
  } finally {
    db.close()
  }
}

const b64 = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)
const bytes = (value: unknown, max = 64 * 1024) => new Uint8Array(decodeBytes(value, undefined, max))

export async function createWebKeyStores (input: { userID: string, baseURL: string }, current: () => boolean) {
  const account = await encryptionAccountScope(input)
  const scope = encodeHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`xim-group-keys:${account}`)))
  const check = () => {
    if (!current())
      throw new Error('The signed-in account changed')
  }
  const vault = desktopVault()
  const hasRecords = async () => vault
    ? callVault<boolean>(vault, 'account.exists', [scope, account])
    : (await run<unknown>(accounts, 'readonly', objects => objects.get(account))) !== undefined
  let pendingExisting: Promise<boolean> | undefined
  const existing = () => {
    pendingExisting ??= hasRecords().catch(error => {
      pendingExisting = undefined
      throw error
    })
    return pendingExisting
  }
  let pendingSealer: Promise<DeviceSealer> | undefined
  const sealer = () => {
    pendingSealer ??= existing().then(found => deviceSealer(scope, found)).catch(error => {
      pendingSealer = undefined
      throw error
    })
    return pendingSealer
  }
  const seal = async (name: string, value: unknown) => {
    const plain = new TextEncoder().encode(JSON.stringify(value))
    try {
      return await (await sealer()).seal(`${account}:${name}`, plain)
    } finally {
      plain.fill(0)
    }
  }
  const unseal = async (name: string, stored: unknown): Promise<any> => {
    const record = stored as { iv?: unknown, data?: unknown } | undefined
    if (!(record?.iv instanceof Uint8Array) || !(record.data instanceof Uint8Array) || record.data.byteLength > maximumRecord)
      throw new Error('Invalid encryption key record')
    const plain = await (await sealer()).open(`${account}:${name}`, new Uint8Array(record.iv), new Uint8Array(record.data))
    try {
      return JSON.parse(new TextDecoder().decode(plain))
    } finally {
      plain.fill(0)
    }
  }

  const accountStore: AccountStore = vault ? {
    async read () {
      check()
      const value = await callVault<StoredAccount | undefined>(vault, 'account.read', [scope, account])
      check()
      return value
    },
    async write (value) {
      check()
      await callVault(vault, 'account.write', [scope, account, value])
    },
    async clear () {
      await callVault(vault, 'account.clear', [scope, account])
      for (const name of [groups, outbox, contacts])
        await run(name, 'readwrite', objects => objects.delete(IDBKeyRange.bound(`${account}:`, `${account}:\uffff`)))
      pendingSealer = undefined
      pendingExisting = undefined
      await removeBrowserDeviceKey(scope)
    },
  } : {
    async read () {
      check()
      const stored = await run<unknown>(accounts, 'readonly', objects => objects.get(account))
      if (stored === undefined)
        return undefined
      const value = await unseal('account', stored)
      check()
      return {
        userID: value.userID, deviceID: value.deviceID, phase: value.phase === 'active' || value.phase === 'reset' ? value.phase : 'pending', recoveryCode: value.recoveryCode,
        secrets: bytes(value.secrets), signingSeed: bytes(value.signingSeed, 32), encryptionPublic: bytes(value.encryptionPublic, 32), issuedAt: value.issuedAt,
      } satisfies StoredAccount
    },
    async write (value) {
      check()
      const record = await seal('account', { userID: value.userID, deviceID: value.deviceID, phase: value.phase, recoveryCode: value.recoveryCode,
        secrets: b64(value.secrets), signingSeed: b64(value.signingSeed), encryptionPublic: b64(value.encryptionPublic), issuedAt: value.issuedAt })
      check()
      await run(accounts, 'readwrite', objects => objects.put(record, account))
    },
    async clear () {
      await run(accounts, 'readwrite', objects => objects.delete(account))
      for (const name of [groups, outbox, contacts])
        await run(name, 'readwrite', objects => objects.delete(IDBKeyRange.bound(`${account}:`, `${account}:\uffff`)))
      pendingSealer = undefined
      await removeBrowserDeviceKey(scope)
    },
  }
  const groupStore: GroupKeyStore = {
    async read (conversationID) {
      check()
      const stored = await run<unknown>(groups, 'readonly', objects => objects.get(`${account}:${conversationID}`))
      const keys = new Map<number, Uint8Array>()
      if (stored === undefined)
        return keys
      // The desktop vault opens them and gives handles (design §5.5): the page never holds a group key.
      if (vault) {
        const record = stored as { iv?: unknown, data?: unknown }
        if (!(record?.iv instanceof Uint8Array) || !(record.data instanceof Uint8Array) || record.data.byteLength > maximumRecord)
          throw new Error('Invalid encryption key record')
        const entries = await callVault<[number, Uint8Array][]>(vault, 'groups.open', [scope, await existing(), `${account}:group:${conversationID}`, new Uint8Array(record.iv), new Uint8Array(record.data)])
        check()
        return new Map(entries)
      }
      const value = await unseal(`group:${conversationID}`, stored)
      for (const [version, encoded] of Array.isArray(value) ? value : [])
        if (Number.isSafeInteger(version) && version > 0)
          keys.set(version, bytes(encoded, 32))
      return keys
    },
    async write (conversationID, keys) {
      check()
      const record = vault
        ? await callVault<{ iv: Uint8Array, data: Uint8Array }>(vault, 'groups.seal', [scope, await existing(), `${account}:group:${conversationID}`, [...keys]])
        : await seal(`group:${conversationID}`, [...keys].map(([version, value]) => [version, b64(value)]))
      check()
      await run(groups, 'readwrite', objects => objects.put(record, `${account}:${conversationID}`))
    },
  }
  const outboxKey = (conversationID: string, messageID: string) => `${account}:${conversationID}:${messageID}`
  const outboxStore: OutboxStore = {
    async put (conversationID, message) {
      check()
      const name = `outbox:${conversationID}:${message.clientMsgID}`
      const record = await seal(name, message)
      check()
      await run(outbox, 'readwrite', objects => objects.put(record, outboxKey(conversationID, message.clientMsgID)))
    },
    async remove (conversationID, messageID) {
      await run(outbox, 'readwrite', objects => objects.delete(outboxKey(conversationID, messageID)))
    },
    async list (conversationID) {
      check()
      const prefix = `${account}:${conversationID}:`
      const range = IDBKeyRange.bound(prefix, `${prefix}\uffff`)
      const [keys, values] = await Promise.all([
        run<IDBValidKey[]>(outbox, 'readonly', objects => objects.getAllKeys(range)),
        run<unknown[]>(outbox, 'readonly', objects => objects.getAll(range)),
      ])
      const messages: IMMessage[] = []
      for (const [index, key] of keys.entries()) {
        const messageID = String(key).slice(prefix.length)
        messages.push(await unseal(`outbox:${conversationID}:${messageID}`, values[index]))
      }
      return messages
    },
  }
  const contactStore: ContactSafetyStore = {
    async read (peer) {
      check()
      const stored = await run<unknown>(contacts, 'readonly', objects => objects.get(`${account}:${peer}`))
      if (stored === undefined)
        return undefined
      const value = await unseal(`contact:${peer}`, stored)
      return typeof value?.ssk === 'string' ? { ssk: value.ssk, verified: value.verified === true, previouslyVerified: value.previouslyVerified === true } : undefined
    },
    async write (peer, value) {
      check()
      const record = await seal(`contact:${peer}`, value)
      check()
      await run(contacts, 'readwrite', objects => objects.put(record, `${account}:${peer}`))
    },
  }
  // In the contacts store, under a key no contact's can take (theirs are `${account}:${peer}`).
  const directoryKey = (userID: string) => `${account}#directory:${userID}`
  const directoryStore: DirectoryStore = {
    async read (userID) {
      check()
      const stored = await run<unknown>(contacts, 'readonly', objects => objects.get(directoryKey(userID)))
      return stored === undefined ? undefined : decodeDirectoryRecord(await unseal(`directory:${userID}`, stored), userID)
    },
    async write (userID, record) {
      check()
      const sealed = await seal(`directory:${userID}`, encodeDirectoryRecord(record))
      check()
      await run(contacts, 'readwrite', objects => objects.put(sealed, directoryKey(userID)))
    },
  }
  return { account: accountStore, groups: groupStore, outbox: outboxStore, contacts: contactStore, directory: directoryStore }
}
