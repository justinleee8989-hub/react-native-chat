/** A string store in the shape of AsyncStorage: the sealed stores take it on, so callers use either alike. */
export interface KeyValueStorage {
  getItem: (name: string) => Promise<string | null>
  setItem: (name: string, value: string) => Promise<void>
  removeItem: (name: string) => Promise<void>
}
