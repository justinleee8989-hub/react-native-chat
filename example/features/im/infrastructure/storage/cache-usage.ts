import { Directory, File, Paths } from 'expo-file-system'
import { Image } from 'expo-image'

/** 我的 → 数据与存储: what the app keeps on this device, by kind, and clearing the cache. */
export type CacheKind = 'video' | 'image' | 'file' | 'voice' | 'other'
export interface CacheUsage {
  /** Bytes of cache by kind; all of it can be downloaded again. */
  kinds: Record<CacheKind, number>
  /** Bytes of the chat database, which clearing the cache keeps. */
  database: number
}
export const cacheKinds: CacheKind[] = ['video', 'image', 'file', 'voice', 'other']
export const cacheUsageSupported = true

const extensions: Record<string, CacheKind> = {}
for (const [kind, list] of Object.entries({
  video: 'mp4 mov m4v 3gp webm mkv avi',
  image: 'jpg jpeg png gif webp heic heif bmp avif',
  voice: 'm4a aac mp3 wav amr opus ogg caf',
  file: 'pdf doc docx xls xlsx ppt pptx txt csv zip rar 7z apk key pages numbers md json rtf',
}) as [CacheKind, string][])
  for (const extension of list.split(' '))
    extensions[extension] = kind
// The image libraries' disk caches name files by hash, without an extension.
const imageCacheFolder = /SDImageCache|ExpoImage|image_manager_disk_cache|coil/i
// A file the app copied for a message still being sent must stay; anything this new is left alone.
const recent = 10 * 60 * 1000

function kindOf (file: File, inImageCache: boolean): CacheKind {
  const extension = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : ''
  return extensions[extension] ?? (inImageCache ? 'image' : 'other')
}
const modified = (file: File) => {
  const time = file.modificationTime
  return time ? (time < 1e12 ? time * 1000 : time) : 0
}

/** Each cache file with its kind; the walk yields between folders so the screen stays responsive. */
async function walk (visit: (file: File, kind: CacheKind) => void) {
  const folders: { directory: Directory, images: boolean }[] = [{ directory: Paths.cache, images: false }]
  while (folders.length) {
    const { directory, images } = folders.pop()!
    let entries: (Directory | File)[] = []
    try {
      entries = directory.list()
    } catch {
      continue
    }
    for (const entry of entries)
      if (entry instanceof Directory)
        folders.push({ directory: entry, images: images || imageCacheFolder.test(entry.name) })
      else
        visit(entry, kindOf(entry, images))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
}

export async function readCacheUsage (): Promise<CacheUsage> {
  const kinds: Record<CacheKind, number> = { video: 0, image: 0, file: 0, voice: 0, other: 0 }
  await walk((file, kind) => {
    kinds[kind] += file.size || 0
  })
  let database = 0
  try {
    const openim = new Directory(Paths.document, 'openim')
    database = openim.exists ? openim.size ?? 0 : 0
  } catch {
    database = 0
  }
  return { kinds, database }
}

/** Deletes the cache files of `kinds`; returns the bytes freed. */
export async function clearCache (kinds: CacheKind[]) {
  const chosen = new Set(kinds)
  const now = Date.now()
  let freed = 0
  await walk((file, kind) => {
    if (!chosen.has(kind) || now - modified(file) < recent)
      return
    const size = file.size || 0
    try {
      file.delete()
      freed += size
    } catch {
      /* A file in use stays; the next clear tries again. */
    }
  })
  if (chosen.has('image'))
    await Promise.all([Image.clearMemoryCache(), Image.clearDiskCache()]).catch(() => false)
  return freed
}
