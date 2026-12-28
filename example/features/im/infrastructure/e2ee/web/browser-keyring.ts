import { callVault, desktopVault } from './desktop-vault-client.ts'

/**
 * The root key that seals this device's records. In a browser it is a non-extractable AES-GCM key
 * in IndexedDB. In the desktop app it never reaches the page: the key vault (a separate process)
 * holds it, Keychain-sealed (on Windows DPAPI), and seals and opens records on request
 * (DESKTOP_KEY_ISOLATION_DESIGN_2026-12-28.md); a key kept in IndexedDB would also lie on the
 * disk in plain (Electron 45 writes its 32 bytes into the profile's LevelDB files).
 */
export interface DeviceSealer {
  seal: (aad: string, plain: Uint8Array) => Promise<{ iv: Uint8Array, data: Uint8Array }>
  open: (aad: string, iv: Uint8Array, data: Uint8Array) => Promise<Uint8Array>
}

export function deviceSealer (scope: string, existingState: boolean): DeviceSealer {
  const vault = desktopVault()
  if (vault)
    return {
      seal: (aad, plain) => callVault(vault, 'seal', [scope, existingState, aad, plain]),
      open: (aad, iv, data) => callVault(vault, 'open', [scope, existingState, aad, iv, data]),
    }
  let key: Promise<CryptoKey> | undefined
  const current = () => {
    key ??= browserDeviceKey(scope, existingState).catch(error => {
      key = undefined
      throw error
    })
    return key
  }
  const additionalData = (aad: string) => new TextEncoder().encode(aad)
  return {
    async seal (aad, plain) {
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: additionalData(aad) }, await current(), plain as BufferSource))
      return { iv, data }
    },
    async open (aad, iv, data) {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: additionalData(aad) }, await current(), data as BufferSource))
    },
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

/** The browser's root key for a scope (never in the desktop app, where the vault keeps it). */
export async function browserDeviceKey (scope: string, existingState: boolean): Promise<CryptoKey> {
  if (desktopVault())
    throw new Error('The desktop root key stays in the key vault')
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
  const vault = desktopVault()
  if (vault) {
    await callVault(vault, 'removeScope', [scope])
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
