export const sameBytes = (a: number[], b: number[]) => a.length === b.length && a.every((byte, index) => byte === b[index])
export const wireBytes = (value: unknown): value is number[] => Array.isArray(value)
  && value.length <= 16 * 1024 * 1024
  && value.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)

export function onlyKeys (value: object, keys: string[], optional: string[] = []): boolean {
  const found = Object.keys(value)
  return keys.every(key => Object.hasOwn(value, key))
    && found.every(key => keys.includes(key) || optional.includes(key))
}
