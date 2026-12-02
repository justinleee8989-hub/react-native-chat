import { randomUUID } from 'expo-crypto'
import { Directory, Paths } from 'expo-file-system'

let initialized = false

/** A process may die before disposal. Clear only this module's previous-session cache. */
export function initializeEncryptedMediaCache (): void {
  if (initialized)
    return
  const root = new Directory(Paths.cache, 'xim-e2ee')
  if (root.exists)
    root.delete()
  root.create({ intermediates: true, idempotent: true })
  initialized = true
}

export function newAttachmentDirectory (): Directory {
  initializeEncryptedMediaCache()
  const directory = new Directory(Paths.cache, 'xim-e2ee', randomUUID())
  directory.create({ intermediates: true })
  return directory
}

export function clearEncryptedMediaCache (): void {
  const root = new Directory(Paths.cache, 'xim-e2ee')
  if (root.exists)
    root.delete()
  initialized = false
}
