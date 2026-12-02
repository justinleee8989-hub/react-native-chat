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
