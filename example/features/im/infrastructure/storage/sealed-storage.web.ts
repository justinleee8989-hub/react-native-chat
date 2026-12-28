import { decodeBytes, encodeBytes, encodeHex } from '../../e2ee/binary'
import { deviceSealer, type DeviceSealer } from '../e2ee/web/browser-keyring'
import type { KeyValueStorage } from './key-value-storage'
import { storage } from './storage'

/**
 * Sealed storage, as on the phones (`sealed-storage.ts`): each value sealed with AES-GCM under this
 * browser's non-extractable key for its store (in the desktop app, by the key vault, which keeps
 * that key), its storage key bound as associated data. A value that does not open throws.
 */
const maximumValue = 8 * 1024 * 1024

/** `label` names the store's key, and its entries' prefix keeps them apart from the other values in the page's storage. */
export function createSealedStorage (label: string): KeyValueStorage {
  const prefix = `${label}:`
  let pendingSealer: Promise<DeviceSealer> | undefined
  function sealer () {
    pendingSealer ??= crypto.subtle.digest('SHA-256', new TextEncoder().encode(label))
      .then(scope => deviceSealer(encodeHex(scope), false))
      .catch(error => {
        pendingSealer = undefined
        throw error
      })
    return pendingSealer
  }
  const associated = (name: string) => `${label}:${name}`
  return {
    async getItem (name: string): Promise<string | null> {
      const raw = await storage.getItem(prefix + name)
      if (!raw)
        return null
      const record = JSON.parse(raw) as { iv?: unknown, data?: unknown }
      const iv = decodeBytes(record.iv, 12)
      const data = decodeBytes(record.data, undefined, maximumValue)
      const plain = await (await sealer()).open(associated(name), new Uint8Array(iv), new Uint8Array(data))
      try {
        return new TextDecoder().decode(plain)
      } finally {
        plain.fill(0)
      }
    },
    async setItem (name: string, value: string) {
      const plain = new TextEncoder().encode(value)
      try {
        const { iv, data } = await (await sealer()).seal(associated(name), plain)
        await storage.setItem(prefix + name, JSON.stringify({ iv: encodeBytes(new Uint8Array(iv).buffer), data: encodeBytes(new Uint8Array(data).buffer) }))
      } finally {
        plain.fill(0)
      }
    },
    removeItem: (name: string) => storage.removeItem(prefix + name),
  }
}

export const homeStorage = createSealedStorage('xim-home')
export const loginStorage = createSealedStorage('xim-session')
export const draftStorage = createSealedStorage('xim-drafts')
