interface KeyValueStorage {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<void>
  removeItem: (key: string) => Promise<void>
}

/**
 * `sealed`, taking over what an older build kept in `plain`: a value found only in plain storage is
 * sealed and removed from there the first time it is read. Writes go to sealed storage only.
 */
export function movingSealedStorage (sealed: KeyValueStorage, plain: KeyValueStorage): KeyValueStorage {
  return {
    async getItem (key) {
      const value = await sealed.getItem(key)
      if (value !== null)
        return value
      const old = await plain.getItem(key).catch(() => null)
      if (old === null)
        return null
      await sealed.setItem(key, old)
      await plain.removeItem(key).catch(() => {})
      return old
    },
    setItem: (key, value) => sealed.setItem(key, value),
    async removeItem (key) {
      await sealed.removeItem(key)
      await plain.removeItem(key).catch(() => {})
    },
  }
}
