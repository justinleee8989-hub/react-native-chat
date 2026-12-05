import { encodeHex } from '../../../e2ee/binary.ts'
import { previewCacheFolder, previewCacheLimit } from '../attachment-object.ts'
import type { MediaRangeFetch } from '../media-range-reader.ts'

// Previews are kept the way the phone keeps them (`previewCacheFile`), in this origin's private file
// system; emptied at sign-out (`clearPreviewCache`).

type Folder = FileSystemDirectoryHandle & { entries?: () => AsyncIterableIterator<[string, FileSystemHandle]> }

async function previews (create: boolean): Promise<Folder | undefined> {
  const root = await navigator.storage?.getDirectory?.()
  return root?.getDirectoryHandle(previewCacheFolder, { create }).catch(() => undefined)
}

async function nameOf (key: string) {
  return encodeHex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))
}

/** The kept ciphertext of the preview at `key` (its URL as the message names it), if it is whole. */
export async function keptPreview (key: string, size: number): Promise<Blob | undefined> {
  try {
    const handle = await (await previews(false))?.getFileHandle(await nameOf(key))
    const file = await handle?.getFile()
    return file?.size === size ? file : undefined
  } catch {
    return undefined
  }
}

// What the kept previews take, counted once and then added to: the folder is gone through again
// only when one more would take it past the limit.
let keptBytes: number | undefined

async function keep (key: string, blob: Blob) {
  const directory = await previews(true)
  if (!directory)
    return
  const handle = await directory.getFileHandle(await nameOf(key), { create: true })
  const writable = await handle.createWritable()
  try {
    await writable.write(blob)
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => {})
    throw error
  }
  if (keptBytes !== undefined && keptBytes + blob.size <= previewCacheLimit) {
    keptBytes += blob.size
    return
  }
  if (!directory.entries)
    return
  const files: File[] = []
  for await (const [, entry] of directory.entries())
    if (entry.kind === 'file')
      files.push(await (entry as FileSystemFileHandle).getFile())
  files.sort((a, b) => b.lastModified - a.lastModified)
  let total = 0
  keptBytes = 0
  for (const file of files) {
    total += file.size
    if (total > previewCacheLimit)
      await directory.removeEntry(file.name).catch(() => {})
    else
      keptBytes = total
  }
}

/** A kept preview that did not open is not kept: the next showing downloads it again. */
export async function dropPreview (key: string) {
  await (await previews(false))?.removeEntry(await nameOf(key)).catch(() => {})
}

/** Emptied at sign-out, with the rest of the account's data on this device. */
export async function clearPreviewCache () {
  keptBytes = undefined
  const root = await navigator.storage?.getDirectory?.()
  await root?.removeEntry(previewCacheFolder, { recursive: true }).catch(() => {})
}

// One download per preview, however many range reads its showing makes at once.
const downloads = new Map<string, Promise<Blob | undefined>>()

async function whole (key: string, size: number, url: string, init: Parameters<MediaRangeFetch>[1], network: MediaRangeFetch) {
  const kept = await keptPreview(key, size)
  if (kept)
    return kept
  const response = await network(url, { ...init, headers: { 'Accept-Encoding': 'identity' } })
  if (response.status !== 200 || !response.body)
    return undefined
  const blob = await new Response(response.body).blob()
  if (blob.size !== size)
    return undefined
  await keep(key, blob).catch(() => {})
  return blob
}

/**
 * Range reads of the preview at `key`, from its kept ciphertext: the first read downloads it whole
 * and keeps it. Each read is still authenticated when it is opened, as one from the network is.
 */
export function previewFetch (key: string, size: number, network: MediaRangeFetch): MediaRangeFetch {
  const source = (url: string, init: Parameters<MediaRangeFetch>[1]) => {
    let pending = downloads.get(key)
    if (!pending) {
      pending = whole(key, size, url, init, network).catch(() => undefined)
      downloads.set(key, pending)
      void pending.finally(() => downloads.delete(key))
    }
    return pending
  }
  return async (url, init) => {
    const range = /^bytes=(\d+)-(\d+)$/.exec(init.headers.Range ?? '')
    const blob = range ? await source(url, init) : undefined
    if (!range || !blob)
      return network(url, init)
    const [start, end] = [Number(range[1]), Number(range[2])]
    return new Response(blob.slice(start, end + 1), {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) },
    })
  }
}
