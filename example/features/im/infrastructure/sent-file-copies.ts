import { Paths } from 'expo-file-system'

/** The name every copy of a file this device sends starts with (`createNativeMedia`). */
export const sentFilePrefix = 'openim-'

/**
 * Where this device keeps the files it sends: a file message may open a local copy only under
 * these (`productFileURL`), never another path of the app a message names.
 */
export function sentFileRoots () {
  return [`${Paths.cache.uri.replace(/\/?$/, '/')}${sentFilePrefix}`]
}
