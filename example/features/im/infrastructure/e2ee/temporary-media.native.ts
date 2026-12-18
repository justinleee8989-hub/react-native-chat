import { CryptoDigestAlgorithm, digestStringAsync, randomUUID } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { originalCacheFolder, originalCacheLimit, previewCacheFolder, previewCacheLimit } from './attachment-object'

let initialized = false

/**
 * Where the system's pickers and the recorder leave their own plain copies of what was chosen or
 * recorded for a message: photos and camera shots, files, voice (ExpoAudio on iOS, Audio on
 * Android). A message reads its copy only until it is sent, in this process, and nothing else here
 * keeps one (a wallpaper is copied out first), yet they stayed after restarts (2026-12-18).
 */
const pickedCopyFolders = ['ImagePicker', 'DocumentPicker', 'ExpoAudio', 'Audio']
function deleteCacheFolder (name: string) {
  const folder = new Directory(Paths.cache, name)
  if (folder.exists)
    folder.delete()
}
function clearPickedCopies () {
  for (const name of pickedCopyFolders)
    try {
      deleteCacheFolder(name)
    } catch {
      // In use or already gone: the next start clears it.
    }
}

/**
 * A process may die before disposal. Clear this module's previous-session cache, and the plain
 * copies the pickers left then.
 */
export function initializeEncryptedMediaCache (): void {
  if (initialized)
    return
  clearPickedCopies()
  deleteCacheFolder('xim-e2ee')
  new Directory(Paths.cache, 'xim-e2ee').create({ intermediates: true, idempotent: true })
  initialized = true
}

export function newAttachmentDirectory (): Directory {
  initializeEncryptedMediaCache()
  const directory = new Directory(Paths.cache, 'xim-e2ee', randomUUID())
  directory.create({ intermediates: true })
  return directory
}

export function clearEncryptedMediaCache (): void {
  deleteCacheFolder('xim-e2ee')
  clearPickedCopies()
  for (const kept of Object.values(keptCaches)) {
    deleteCacheFolder(kept.folder)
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
