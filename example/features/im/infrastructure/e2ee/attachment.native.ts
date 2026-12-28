import { getRandomBytesAsync, randomUUID } from 'expo-crypto'
import { Directory, File, FileMode } from 'expo-file-system'
import { fetch } from 'expo/fetch'

import type { EncryptedAttachmentDescriptor, MediaInput } from '../../domain/types'
import { encodeBytes } from '../../e2ee/binary'
import { getSDKClient } from '../openim/client'
import { attachmentFileName, exportedFileName, voiceMimeType } from './attachment-name'
import { ciphertextSize, encryptedAttachmentCause } from './attachment-object'
import { createAttachmentPreview } from './attachment-preview.native'
import { runNativeMediaWork } from './native-media-work'
import { newAttachmentDirectory, previewCacheFile, prunePreviewCache } from './temporary-media.native'

export interface AttachmentSecret {
  fileKey: Uint8Array
  noncePrefix: Uint8Array
}

export type AttachmentRole = 'original' | 'thumbnail' | 'cover'

export function nativePath (file: File): string {
  if (!file.uri.startsWith('file://'))
    throw new Error('Attachment must be copied into app storage')
  return decodeURIComponent(file.uri.slice('file://'.length))
}

function checkURL (url: string): string {
  if (!/^https?:\/\/[^\s]+$/.test(url))
    throw new Error('Invalid encrypted attachment URL')
  return url
}

function checkSize (size: number): bigint {
  if (!Number.isSafeInteger(size) || size < 0)
    throw new Error('Invalid encrypted attachment size')
  return BigInt(size)
}

function requireCurrent (current: () => boolean): void {
  if (!current())
    throw new Error('The signed-in account changed')
}

export async function newAttachmentSecret (): Promise<AttachmentSecret> {
  const random = await getRandomBytesAsync(40)
  try {
    return { fileKey: random.slice(0, 32), noncePrefix: random.slice(32) }
  } finally {
    random.fill(0)
  }
}

export async function attachmentCommand (source: File, staging: File, destination: File, plaintextBytes: number, secret: AttachmentSecret, role: AttachmentRole) {
  const bindings = await import('@xim/e2ee')
  const kind = {
    original: bindings.AttachmentKind.Original,
    thumbnail: bindings.AttachmentKind.Thumbnail,
    cover: bindings.AttachmentKind.Cover,
  }[role]
  const fileKey = Uint8Array.from(secret.fileKey)
  const request = bindings.AttachmentFileRequest.create({
    source: nativePath(source),
    staging: nativePath(staging),
    destination: nativePath(destination),
    plaintextBytes: checkSize(plaintextBytes),
    fileKey: fileKey.buffer,
    noncePrefix: Uint8Array.from(secret.noncePrefix).buffer,
    kind,
  })
  return { bindings, request, fileKey }
}

/** Photos up to this size keep their full image's ciphertext with the previews. */
const keptOriginalLimit = 8 * 1024 * 1024

/** The caller owns the secret and persists it in the encrypted outbox for retries. */
export async function uploadEncryptedAttachment (
  input: { uri: string, role: AttachmentRole },
  secret: AttachmentSecret,
  current: () => boolean
): Promise<{ url: string, size: number }> {
  requireCurrent(current)
  const dir = newAttachmentDirectory()
  const local = new File(dir, 'source')
  const staging = new File(dir, 'ciphertext-part')
  const sealed = new File(dir, 'ciphertext')
  try {
    await new File(input.uri).copy(local)
    if (!local.exists)
      throw new Error('Attachment is unavailable')
    const size = local.size
    const { bindings, request, fileKey } = await attachmentCommand(local, staging, sealed, size, secret, input.role)
    try {
      await runNativeMediaWork(() => bindings.sealAttachmentFile(request), current)
    } finally {
      fileKey.fill(0)
    }
    requireCurrent(current)
    const sdk = await getSDKClient()
    requireCurrent(current)
    const name = randomUUID()
    const upload = await sdk.uploadFile({
      name,
      uuid: name,
      contentType: 'application/octet-stream',
      filepath: nativePath(sealed),
      cause: encryptedAttachmentCause,
    })
    requireCurrent(current)
    const url = checkURL(upload.url)
    // A sent photo's or video's preview is kept as a received one would be: the bubble shows it from
    // here once the message is sent, instead of downloading what was just uploaded.
    if (input.role !== 'original')
      try {
        const kept = await previewCacheFile(url)
        if (kept.exists)
          kept.delete()
        await sealed.copy(kept)
        prunePreviewCache(kept.size)
      } catch { /* Not kept: downloaded the first time it shows. */ }
    return { url, size }
  } finally {
    if (dir.exists)
      dir.delete()
  }
}

async function downloadCiphertext (url: string, file: File, plaintextBytes: number, current: () => boolean): Promise<void> {
  const expectedSize = ciphertextSize(plaintextBytes)
  if (!Number.isSafeInteger(expectedSize))
    throw new Error('Encrypted attachment size exceeds local storage limits')
  const controller = new AbortController()
  const response = await fetch(checkURL(url), { signal: controller.signal })
  if (!response.ok || !response.body) {
    controller.abort()
    throw new Error('Encrypted attachment download failed')
  }
  const reader = response.body.getReader()
  try {
    file.create()
    const handle = file.open(FileMode.WriteOnly)
    let received = 0
    try {
      for (;;) {
        requireCurrent(current)
        const { done, value } = await reader.read()
        if (done)
          break
        received += value.byteLength
        if (received > expectedSize)
          throw new Error('Encrypted attachment exceeds its authenticated size')
        await handle.writeBytes(value)
      }
    } finally {
      handle.close()
    }
    if (received !== expectedSize)
      throw new Error('Encrypted attachment is incomplete')
  } finally {
    controller.abort()
    reader.releaseLock()
  }
}

export interface OpenedAttachment {
  uri: string
  dispose: () => void
}

/** What an opened attachment is for: shown in the app, or handed to the system or another app. */
export type AttachmentPurpose = 'show' | 'export'

/**
 * Shown pictures (thumbnails, video covers, photos up to this size) are decrypted in memory and
 * shown from a data: URI: their plaintext never reaches the disk. Larger ones, and what is handed
 * to another app, still go through a file in the cache, removed when done (and at every start).
 */
const shownInMemoryLimit = 16 * 1024 * 1024
const rangeBytes = 1024 * 1024

function imageMime (role: AttachmentRole, mime?: string): string {
  if (role !== 'original')
    return 'image/jpeg'
  return mime && /^image\/[a-z0-9.+-]+$/i.test(mime) ? mime : 'image/jpeg'
}

/** Decrypts the ciphertext in `encrypted` a range at a time, in memory. */
async function openInMemory (encrypted: File, plaintextBytes: number, secret: AttachmentSecret, role: AttachmentRole, current: () => boolean): Promise<Uint8Array<ArrayBuffer>> {
  const bindings = await import('@xim/e2ee')
  const kind = { original: bindings.AttachmentKind.Original, thumbnail: bindings.AttachmentKind.Thumbnail, cover: bindings.AttachmentKind.Cover }[role]
  const plaintext = new Uint8Array(plaintextBytes)
  const handle = encrypted.open(FileMode.ReadOnly)
  try {
    for (let start = 0; start < plaintextBytes; start += rangeBytes) {
      requireCurrent(current)
      const length = Math.min(rangeBytes, plaintextBytes - start)
      const range = bindings.planAttachmentRange(BigInt(plaintextBytes), BigInt(start), BigInt(length))
      handle.offset = Number(range.start)
      const ciphertext = await handle.readBytes(Number(range.end - range.start + 1n))
      const fileKey = Uint8Array.from(secret.fileKey)
      try {
        const opened = await runNativeMediaWork(() => bindings.openAttachmentRange({
          plaintextBytes: BigInt(plaintextBytes), start: BigInt(start), length: BigInt(length), kind,
          ciphertext: ciphertext.buffer, fileKey: fileKey.buffer, noncePrefix: Uint8Array.from(secret.noncePrefix).buffer,
        }), current)
        if (opened.byteLength !== length)
          throw new Error('Encrypted attachment range is incomplete')
        plaintext.set(new Uint8Array(opened), start)
      } finally {
        fileKey.fill(0)
      }
    }
    return plaintext
  } catch (error) {
    plaintext.fill(0)
    throw error
  } finally {
    handle.close()
  }
}

/** Callers pass only metadata that was obtained from an authenticated encrypted message. */
export async function downloadEncryptedAttachment (
  input: { url: string, size: number, role: AttachmentRole, name?: string, keep?: boolean, image?: string },
  secret: AttachmentSecret,
  current: () => boolean
): Promise<OpenedAttachment> {
  requireCurrent(current)
  checkSize(input.size)
  // `image`: a picture to show (its type), opened in memory.
  const inMemory = input.image !== undefined && input.size > 0 && input.size <= shownInMemoryLimit
  const dir = newAttachmentDirectory()
  const encrypted = new File(dir, 'ciphertext')
  const exported = input.name === undefined ? dir : new Directory(dir, 'export')
  const output = new File(exported, input.name === undefined ? 'plaintext' : exportedFileName(input.name))
  // The native publisher requires one directory; sanitized names cannot start with a dot.
  const staging = new File(exported, '.plaintext-part')
  try {
    if (exported !== dir && !inMemory)
      exported.create()
    // A preview shown before is opened from its kept ciphertext: no network, so it shows offline too.
    const kept = input.role === 'original' ? 'original' : 'preview'
    const cached = kept === 'preview' || input.keep ? await previewCacheFile(input.url, kept) : undefined
    const reused = !!cached?.exists && cached.size === ciphertextSize(input.size)
    if (reused)
      await cached!.copy(encrypted)
    else
      await downloadCiphertext(input.url, encrypted, input.size, current)
    requireCurrent(current)
    let shown: string | undefined
    if (inMemory) {
      try {
        const plaintext = await openInMemory(encrypted, input.size, secret, input.role, current)
        try {
          shown = `data:${input.image};base64,${encodeBytes(plaintext.buffer)}`
        } finally {
          plaintext.fill(0)
        }
      } catch (error) {
        if (reused && cached!.exists)
          cached!.delete()
        throw error
      }
    } else {
      const { bindings, request, fileKey } = await attachmentCommand(encrypted, staging, output, input.size, secret, input.role)
      try {
        await runNativeMediaWork(() => bindings.openAttachmentFile(request), current)
      } catch (error) {
        // A kept copy that does not open is not kept: the next showing downloads it again.
        if (reused && cached!.exists)
          cached!.delete()
        throw error
      } finally {
        fileKey.fill(0)
      }
    }
    requireCurrent(current)
    if (cached && !reused)
      try {
        if (cached.exists)
          cached.delete()
        await encrypted.copy(cached)
        prunePreviewCache(cached.size, kept)
      } catch { /* Not kept: it is downloaded again the next time. */ }
    if (shown !== undefined) {
      dir.delete()
      return { uri: shown, dispose: () => {} }
    }
    encrypted.delete()
    return {
      uri: output.uri,
      dispose: () => {
        if (dir.exists)
          dir.delete()
      },
    }
  } catch (error) {
    if (dir.exists)
      dir.delete()
    throw error
  }
}

export async function prepareEncryptedAttachment (
  input: { uri: string, name: string, mime: string, width?: number, height?: number, duration?: number },
  secret: AttachmentSecret,
  current: () => boolean
): Promise<EncryptedAttachmentDescriptor> {
  const { url, size } = await uploadEncryptedAttachment({ uri: input.uri, role: 'original' }, secret, current)
  return {
    url,
    size,
    key: encodeBytes(secret.fileKey.slice().buffer),
    noncePrefix: encodeBytes(secret.noncePrefix.slice().buffer),
    name: input.name,
    mime: input.mime,
    width: input.width ?? 0,
    height: input.height ?? 0,
    duration: input.duration ?? 0,
  }
}

export async function prepareChatAttachment (
  media: MediaInput,
  secret: AttachmentSecret,
  current: () => boolean
): Promise<EncryptedAttachmentDescriptor> {
  const original = new File(media.uri)
  const mime = media.mimeType || (media.type === 'audio' ? voiceMimeType(media.uri) : 'application/octet-stream')
  const descriptor = await prepareEncryptedAttachment({
    ...media,
    name: attachmentFileName(media.type, media.name || original.name || media.type, mime),
    mime,
  }, secret, current)
  if (media.type !== 'image' && media.type !== 'video')
    return { ...descriptor, kind: media.type === 'audio' ? 'voice' : 'file' }

  requireCurrent(current)
  const preview = await createAttachmentPreview(media)
  try {
    if (!preview)
      throw new Error('Attachment preview is unavailable')
    const { url, size } = await uploadEncryptedAttachment({ uri: preview.file.uri, role: media.type === 'video' ? 'cover' : 'thumbnail' }, secret, current)
    return { ...descriptor, kind: media.type, thumb: url, thumbSize: size, thumbPurpose: media.type === 'video' ? 'cover' : 'thumbnail', duration: descriptor.duration || preview.duration }
  } finally {
    preview?.dispose()
  }
}

export async function openEncryptedAttachment (
  media: EncryptedAttachmentDescriptor,
  current: () => boolean,
  role: 'original' | 'thumbnail' = 'original',
  purpose: AttachmentPurpose = 'export'
): Promise<OpenedAttachment> {
  const fileKey = Uint8Array.from(atob(media.key), char => char.charCodeAt(0))
  try {
    const noncePrefix = Uint8Array.from(atob(media.noncePrefix), char => char.charCodeAt(0))
    if (role === 'thumbnail') {
      if (!media.thumb || media.thumbSize === undefined || media.thumbSize > 2 * 1024 * 1024)
        throw new Error('Encrypted thumbnail metadata is unavailable')
      const thumbRole = media.thumbPurpose ?? 'thumbnail'
      return await downloadEncryptedAttachment({ url: media.thumb, size: media.thumbSize, role: thumbRole, image: purpose === 'show' ? imageMime(thumbRole) : undefined }, { fileKey, noncePrefix }, current)
    }
    // A photo's full image is kept (as ciphertext, like previews): opened again, it shows at once.
    const keep = media.kind === 'image' && media.size <= keptOriginalLimit
    const image = purpose === 'show' && media.kind === 'image' ? imageMime('original', media.mime) : undefined
    return await downloadEncryptedAttachment({ url: media.url, size: media.size, role, name: media.name, keep, image }, { fileKey, noncePrefix }, current)
  } finally {
    fileKey.fill(0)
  }
}
