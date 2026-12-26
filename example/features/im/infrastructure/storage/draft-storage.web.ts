import { movingSealedStorage } from './moving-sealed-storage'
import { draftSealedStorage } from './sealed-storage'

// Sealed under this browser's key for drafts, as on the phones; one an older build left in plain
// localStorage moves over when read.
export const draftStorage = movingSealedStorage(draftSealedStorage, {
  getItem: async (key: string) => localStorage.getItem(key),
  setItem: async (key: string, value: string) => localStorage.setItem(key, value),
  removeItem: async (key: string) => localStorage.removeItem(key),
})
