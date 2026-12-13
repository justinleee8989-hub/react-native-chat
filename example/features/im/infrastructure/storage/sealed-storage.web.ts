import { decodeBytes, encodeBytes, encodeHex } from '../../e2ee/binary'
import { browserDeviceKey } from '../e2ee/web/browser-keyring'
import { storage } from './storage'

/**
 * Storage for what the app shows before it has signed in (the home list, with its decrypted
 * previews), as on the phones: each value sealed with AES-GCM under this browser's non-extractable
 * key for it, its storage key bound as associated data. A value that does not open throws, and the
 * home list then starts without it.
 */
const maximumValue = 8 * 1024 * 1024
let pendingKey: Promise<CryptoKey> | undefined
function key () {
  pendingKey ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode('xim-home'))
    .then(scope => browserDeviceKey(encodeHex(scope), false))
    .catch(error => {
      pendingKey = undefined
      throw error
    })
  return pendingKey
}
const associated = (name: string) => new TextEncoder().encode(`xim-home:${name}`)

export const sealedStorage = {
  async getItem (name: string): Promise<string | null> {
    const raw = await storage.getItem(name)
    if (!raw)
      return null
    const record = JSON.parse(raw) as { iv?: unknown, data?: unknown }
    const iv = decodeBytes(record.iv, 12)
    const data = decodeBytes(record.data, undefined, maximumValue)
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: associated(name) }, await key(), data))
    try {
      return new TextDecoder().decode(plain)
    } finally {
      plain.fill(0)
    }
  },
  async setItem (name: string, value: string) {
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const plain = new TextEncoder().encode(value)
    try {
      const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: associated(name) }, await key(), plain)
      await storage.setItem(name, JSON.stringify({ iv: encodeBytes(iv.buffer), data: encodeBytes(data) }))
    } finally {
      plain.fill(0)
    }
  },
  removeItem: (name: string) => storage.removeItem(name),
}
