import { decodeBytes, encodeBytes, encodeHex } from '../../e2ee/binary'
import { browserDeviceKey } from '../e2ee/web/browser-keyring'
import type { KeyValueStorage } from './key-value-storage'
import { storage } from './storage'

/**
 * Sealed storage, as on the phones (`sealed-storage.ts`): each value sealed with AES-GCM under this
 * browser's non-extractable key for its store, its storage key bound as associated data. A value
 * that does not open throws.
 */
const maximumValue = 8 * 1024 * 1024

/** `prefix` keeps its entries apart from the other values in the page's storage. */
export function createSealedStorage (label: string, prefix = ''): KeyValueStorage {
  let pendingKey: Promise<CryptoKey> | undefined
  function key () {
    pendingKey ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(label))
      .then(scope => browserDeviceKey(encodeHex(scope), false))
      .catch(error => {
        pendingKey = undefined
        throw error
      })
    return pendingKey
  }
  const associated = (name: string) => new TextEncoder().encode(`${label}:${name}`)
  return {
    async getItem (name: string): Promise<string | null> {
      const raw = await storage.getItem(prefix + name)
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
        await storage.setItem(prefix + name, JSON.stringify({ iv: encodeBytes(iv.buffer), data: encodeBytes(data) }))
      } finally {
        plain.fill(0)
      }
    },
    removeItem: (name: string) => storage.removeItem(prefix + name),
  }
}

export const sealedStorage = createSealedStorage('xim-home')
export const secretStorage = createSealedStorage('xim-session', 'xim-session:')
export const draftSealedStorage = createSealedStorage('xim-drafts', 'xim-drafts:')
