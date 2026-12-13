import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { originalCacheFolder, originalCacheLimit, previewCacheFolder, previewCacheLimit } from './attachment-object'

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
  for (const kept of Object.values(keptCaches)) {
    const folder = new Directory(Paths.cache, kept.folder)
    if (folder.exists)
      folder.delete()
    kept.bytes = undefined
  }
  initialized = false
}

/** What is kept: previews (thumbnails, video covers) and photos' full images, each in its own folder. */
export type KeptMedia = 'preview' | 'original'
// What each folder's files take, counted once and then added to: the folder is gone through again
// only when one more would take it past its limit.
const keptCaches: Record<KeptMedia, { folder: string, limit: number, bytes?: number }> = {
  preview: { folder: previewCacheFolder, limit: previewCacheLimit },
  original: { folder: originalCacheFolder, limit: originalCacheLimit },
}

/** Where the ciphertext of the preview (or full image) at `url` is kept. */
export async function previewCacheFile (url: string, kind: KeptMedia = 'preview'): Promise<File> {
  const root = new Directory(Paths.cache, keptCaches[kind].folder)
  root.create({ intermediates: true, idempotent: true })
  return new File(root, await digestStringAsync(CryptoDigestAlgorithm.SHA256, url))
}

/** A file of `bytes` was kept: past its folder's limit, the ones kept longest are removed first. */
export function prunePreviewCache (bytes: number, kind: KeptMedia = 'preview'): void {
  const kept = keptCaches[kind]
  if (kept.bytes !== undefined && kept.bytes + bytes <= kept.limit) {
    kept.bytes += bytes
    return
  }
  const root = new Directory(Paths.cache, kept.folder)
  if (!root.exists)
    return
  const files = root.list().filter(item => item instanceof File)
    .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0))
  let total = 0
  kept.bytes = 0
  for (const file of files) {
    total += file.size
    if (total > kept.limit)
      file.delete()
    else
      kept.bytes = total
  }
}
