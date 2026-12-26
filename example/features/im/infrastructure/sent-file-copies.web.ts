/** A file this page sends is a blob URL it created itself (`createWebMedia`). */
export function sentFileRoots () {
  return typeof location === 'undefined' ? [] : [`blob:${location.origin}/`]
}
