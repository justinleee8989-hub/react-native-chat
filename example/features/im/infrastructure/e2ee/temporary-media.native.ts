import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { previewCacheFolder, previewCacheLimit } from './attachment-object'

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
  const previews = new Directory(Paths.cache, previewCacheFolder)
  if (previews.exists)
    previews.delete()
  initialized = false
  previewBytes = undefined
}

/** Where the ciphertext of the preview at `url` is kept (`previewCacheFolder`). */
export async function previewCacheFile (url: string): Promise<File> {
  const root = new Directory(Paths.cache, previewCacheFolder)
  root.create({ intermediates: true, idempotent: true })
  return new File(root, await digestStringAsync(CryptoDigestAlgorithm.SHA256, url))
}

// What the kept previews take, counted once and then added to: the folder is gone through again
// only when one more would take it past the limit.
let previewBytes: number | undefined

/** A preview of `bytes` was kept: past the limit, the previews kept longest are removed first. */
export function prunePreviewCache (bytes: number): void {
  if (previewBytes !== undefined && previewBytes + bytes <= previewCacheLimit) {
    previewBytes += bytes
    return
  }
  const root = new Directory(Paths.cache, previewCacheFolder)
  if (!root.exists)
    return
  const files = root.list().filter(item => item instanceof File)
    .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0))
  let total = 0
  previewBytes = 0
  for (const file of files) {
    total += file.size
    if (total > previewCacheLimit)
      file.delete()
    else
      previewBytes = total
  }
}
