import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { deleteItemAsync, getItemAsync, setItemAsync, WHEN_UNLOCKED_THIS_DEVICE_ONLY } from 'expo-secure-store'
import type { IMMessage } from '../../domain/types'
import { decodeBytes, encodeBytes, encodeHex } from '../../e2ee/binary'
import type { AccountStore, StoredAccount } from './group-keys/account-keys'
import type { OutboxStore } from './group-keys/chat'
import type { ContactSafetyStore } from './group-keys/contact-safety'
import { decodeDirectoryRecord, encodeDirectoryRecord, type DirectoryStore } from './group-keys/device-directory'
import type { GroupKeyStore } from './group-keys/group-keys'

/** This device's account secrets, opened group keys, outbox, contact records and the devices last read of each account, each a file
 * sealed with AES-GCM under a per-account key that stays in the keychain (this device only,
 * readable while unlocked). The record's name is bound as associated data. */
const keyOptions = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const maximumRecord = 4 * 1024 * 1024

const b64 = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)
const bytes = (value: unknown, max = 64 * 1024) => new Uint8Array(decodeBytes(value, undefined, max))
const hash = (text: string) => digestStringAsync(CryptoDigestAlgorithm.SHA256, text)

export async function createNativeKeyStores (input: { userID: string, baseURL: string }, current: () => boolean) {
  const account = JSON.stringify([input.baseURL.replace(/\/+$/, ''), input.userID])
  const scope = await hash(`xim-group-keys:${account}`)
  const keyName = `xim.e2ee.keys.${scope}`
  const folder = new Directory(Paths.document, 'xim-e2ee-keys', scope)
  const check = () => {
    if (!current())
      throw new Error('The signed-in account changed')
  }
  let pendingKey: Promise<AESEncryptionKey> | undefined
  const key = () => {
    pendingKey ??= (async () => {
      let stored = await getItemAsync(keyName, keyOptions)
      if (stored !== null && !/^[a-f0-9]{64}$/.test(stored))
        throw new Error('The encryption key store key is invalid')
      if (stored === null) {
        if (folder.exists && folder.list().length)
          throw new Error('The encryption key store key is missing')
        const random = await getRandomBytesAsync(32)
        stored = encodeHex(random)
        random.fill(0)
        await setItemAsync(keyName, stored, keyOptions)
      }
      return AESEncryptionKey.import(stored, 'hex')
    })().catch(error => {
      pendingKey = undefined
      throw error
    })
    return pendingKey
  }
  // A record's file, by name: its path hashes the name and is joined as a URL, which showed up in the
  // profile of opening a chat (several records read each time, Xiaomi 2026-12-12). Only the path is
  // kept; whether the file exists and what it holds are read each time.
  const files = new Map<string, Promise<File>>()
  const fileOf = (name: string) => {
    let found = files.get(name)
    if (!found) {
      if (files.size >= 500)
        files.clear()
      found = hash(name).then(digest => new File(folder, `${digest}.bin`))
      found.catch(() => files.delete(name))
      files.set(name, found)
    }
    return found
  }
  const write = async (name: string, value: unknown) => {
    check()
    folder.create({ intermediates: true, idempotent: true })
    const plain = new TextEncoder().encode(JSON.stringify(value))
    try {
      const sealed = await aesEncryptAsync(plain, await key(), { additionalData: new TextEncoder().encode(`${account}:${name}`) })
      const file = await fileOf(name)
      const temporary = new File(folder, `${file.name}.part`)
      await temporary.write(await sealed.combined())
      temporary.move(file, { overwrite: true })
    } finally {
      plain.fill(0)
    }
  }
  const read = async (name: string): Promise<any> => {
    check()
    const file = await fileOf(name)
    if (!file.exists)
      return undefined
    const combined = await file.bytes()
    if (combined.byteLength > maximumRecord)
      throw new Error('Invalid encryption key record')
    const plain = await aesDecryptAsync(AESSealedData.fromCombined(combined), await key(), { additionalData: new TextEncoder().encode(`${account}:${name}`) })
    try {
      return JSON.parse(new TextDecoder().decode(plain))
    } finally {
      plain.fill(0)
    }
  }
  const remove = async (name: string) => {
    const file = await fileOf(name)
    if (file.exists)
      file.delete()
  }

  const accountStore: AccountStore = {
    async read () {
      const value = await read('account')
      if (value === undefined)
        return undefined
      check()
      return {
        userID: value.userID, deviceID: value.deviceID, phase: value.phase === 'active' || value.phase === 'reset' ? value.phase : 'pending', recoveryCode: value.recoveryCode,
        secrets: bytes(value.secrets), signingSeed: bytes(value.signingSeed, 32), encryptionPublic: bytes(value.encryptionPublic, 32), issuedAt: value.issuedAt,
      } satisfies StoredAccount
    },
    write: value => write('account', { userID: value.userID, deviceID: value.deviceID, phase: value.phase, recoveryCode: value.recoveryCode,
      secrets: b64(value.secrets), signingSeed: b64(value.signingSeed), encryptionPublic: b64(value.encryptionPublic), issuedAt: value.issuedAt }),
    async clear () {
      if (folder.exists)
        folder.delete()
      pendingKey = undefined
      await deleteItemAsync(keyName, keyOptions)
    },
  }
  const groupStore: GroupKeyStore = {
    async read (conversationID) {
      const value = await read(`group:${conversationID}`)
      const keys = new Map<number, Uint8Array>()
      for (const [version, encoded] of Array.isArray(value) ? value : [])
        if (Number.isSafeInteger(version) && version > 0)
          keys.set(version, bytes(encoded, 32))
      return keys
    },
    write: (conversationID, keys) => write(`group:${conversationID}`, [...keys].map(([version, value]) => [version, b64(value)])),
  }
  // One index record per conversation keeps the outbox listable without naming files after IDs.
  const outboxIndex = async (conversationID: string): Promise<string[]> => {
    const value = await read(`outbox-index:${conversationID}`)
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  }
  let outboxQueue = Promise.resolve()
  const serial = <T>(work: () => Promise<T>) => {
    const next = outboxQueue.then(work)
    outboxQueue = next.then(() => {}, () => {})
    return next
  }
  const outboxStore: OutboxStore = {
    put: (conversationID, message) => serial(async () => {
      await write(`outbox:${conversationID}:${message.clientMsgID}`, message)
      const ids = await outboxIndex(conversationID)
      if (!ids.includes(message.clientMsgID))
        await write(`outbox-index:${conversationID}`, [...ids, message.clientMsgID])
    }),
    remove: (conversationID, messageID) => serial(async () => {
      await remove(`outbox:${conversationID}:${messageID}`)
      const ids = await outboxIndex(conversationID)
      if (ids.includes(messageID))
        await write(`outbox-index:${conversationID}`, ids.filter(id => id !== messageID))
    }),
    async list (conversationID) {
      const messages: IMMessage[] = []
      for (const id of await outboxIndex(conversationID)) {
        const message = await read(`outbox:${conversationID}:${id}`)
        if (message)
          messages.push(message)
      }
      return messages
    },
  }
  const contactStore: ContactSafetyStore = {
    async read (peer) {
      const value = await read(`contact:${peer}`)
      return typeof value?.ssk === 'string' ? { ssk: value.ssk, verified: value.verified === true, previouslyVerified: value.previouslyVerified === true } : undefined
    },
    write: (peer, value) => write(`contact:${peer}`, value),
  }
  const directoryStore: DirectoryStore = {
    read: async userID => decodeDirectoryRecord(await read(`directory:${userID}`), userID),
    write: (userID, record) => write(`directory:${userID}`, encodeDirectoryRecord(record)),
  }
  return { account: accountStore, groups: groupStore, outbox: outboxStore, contacts: contactStore, directory: directoryStore }
}
