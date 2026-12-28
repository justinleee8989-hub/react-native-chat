import { isDesktopApp } from '../../../shared/desktop-app.ts'

/**
 * The desktop shell's Keychain bridge (desktop/e2ee/preload.cjs). In the desktop app the root key
 * comes from there, sealed by the Keychain under the app's signature (on Windows by DPAPI, per
 * Windows user; desktop/README.md): a key kept in IndexedDB lies
 * on the disk in plain, non-extractable or not (Electron 45 writes its 32 bytes into the profile's
 * LevelDB files). The bytes are imported non-extractable and wiped at once (2026-12-26).
 */
interface DesktopKeyring {
  version: 1
  readDeviceKey: (request: { scope: string, existingState: boolean }) => Promise<Uint8Array>
  removeDeviceKey: (request: { scope: string }) => Promise<void>
}

function desktopKeyring (): DesktopKeyring | undefined {
  if (!isDesktopApp)
    return undefined
  const bridge = (globalThis as { ximEncryptionKeyring?: DesktopKeyring }).ximEncryptionKeyring
  // Never back to IndexedDB in the desktop app: that would put the key on the disk in plain.
  if (bridge?.version !== 1 || typeof bridge.readDeviceKey !== 'function' || typeof bridge.removeDeviceKey !== 'function')
    throw new Error('The desktop encryption keyring is unavailable')
  return bridge
}

const desktopKeys = new Map<string, Promise<CryptoKey>>()

async function desktopDeviceKey (keyring: DesktopKeyring, scope: string, existingState: boolean): Promise<CryptoKey> {
  const raw = await keyring.readDeviceKey({ scope, existingState })
  try {
    return await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  } finally {
    raw.fill(0)
  }
}

const keyStore = 'keys'

async function keyDatabase (): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let abandoned = false
    const request = indexedDB.open('xim-e2ee-keyring', 1)
    request.onupgradeneeded = () => request.result.createObjectStore(keyStore)
    request.onsuccess = () => {
      const database = request.result
      if (abandoned) {
        database.close()
        return
      }
      database.onversionchange = () => database.close()
      resolve(database)
    }
    request.onerror = () => reject(new Error('Could not open the encryption keyring'))
    request.onblocked = () => {
      abandoned = true
      reject(new Error('The encryption keyring is busy'))
    }
  })
}

export async function browserDeviceKey (scope: string, existingState: boolean): Promise<CryptoKey> {
  const keyring = desktopKeyring()
  if (keyring) {
    let key = desktopKeys.get(scope)
    if (!key) {
      key = desktopDeviceKey(keyring, scope, existingState)
      desktopKeys.set(scope, key)
      key.catch(() => desktopKeys.delete(scope))
    }
    return key
  }
  const database = await keyDatabase()
  try {
    const stored: unknown = await new Promise((resolve, reject) => {
      const request = database.transaction(keyStore).objectStore(keyStore).get(scope)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(new Error('Could not read the encryption keyring'))
    })
    if (stored !== undefined) {
      if (!(stored instanceof CryptoKey) || stored.extractable || stored.type !== 'secret'
        || stored.algorithm.name !== 'AES-GCM' || (stored.algorithm as AesKeyAlgorithm).length !== 256 || !stored.usages.includes('encrypt') || !stored.usages.includes('decrypt'))
        throw new Error('Invalid browser encryption key')
      return stored
    }
    if (existingState)
      throw new Error('The encryption key for this browser is missing')
    const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(keyStore, 'readwrite')
      transaction.objectStore(keyStore).add(key, scope)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(new Error('Could not save the browser encryption key'))
    })
    return key
  } finally {
    database.close()
  }
}


/** Caller holds the device storage lock and a persisted single-archive intent. */
export async function removeBrowserDeviceKey (scope: string): Promise<void> {
  if (!/^[a-f0-9]{64}$/.test(scope))
    throw new Error('Invalid encryption storage scope')
  const keyring = desktopKeyring()
  if (keyring) {
    desktopKeys.delete(scope)
    await keyring.removeDeviceKey({ scope })
    return
  }
  const database = await keyDatabase()
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction(keyStore, 'readwrite')
      transaction.objectStore(keyStore).delete(scope)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(new Error('Could not remove the browser encryption key'))
    })
  } finally {
    database.close()
  }
}
