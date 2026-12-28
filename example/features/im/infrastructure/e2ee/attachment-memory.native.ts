import { FileMode, type File } from 'expo-file-system'

import type { AttachmentRole, AttachmentSecret } from './attachment.native'
import { nativeRangeCipher } from './media-range.native'

/**
 * Shown pictures (thumbnails, video covers, photos up to this size) are decrypted in memory and
 * shown from a data: URI: their plaintext never reaches the disk. Larger ones, and what is handed
 * to another app, still go through a file in the cache, removed when done (and at every start).
 */
export const shownInMemoryLimit = 16 * 1024 * 1024
const rangeBytes = 1024 * 1024

/** The type a shown picture's data: URI declares; previews are always JPEG. */
export function imageMime (role: AttachmentRole, mime?: string): string {
  if (role !== 'original')
    return 'image/jpeg'
  return mime && /^image\/[a-z0-9.+-]+$/i.test(mime) ? mime : 'image/jpeg'
}

/** Decrypts the ciphertext in `encrypted` a range at a time, in memory. The caller clears the result. */
export async function openInMemory (encrypted: File, plaintextBytes: number, secret: AttachmentSecret, role: AttachmentRole, current: () => boolean): Promise<Uint8Array<ArrayBuffer>> {
  const cipher = await nativeRangeCipher(role, current)
  const plaintext = new Uint8Array(plaintextBytes)
  const handle = encrypted.open(FileMode.ReadOnly)
  try {
    for (let start = 0; start < plaintextBytes; start += rangeBytes) {
      if (!current())
        throw new Error('The signed-in account changed')
      const length = Math.min(rangeBytes, plaintextBytes - start)
      const range = cipher.plan(BigInt(plaintextBytes), BigInt(start), BigInt(length))
      handle.offset = Number(range.start)
      const ciphertext = await handle.readBytes(Number(range.end - range.start + 1n))
      const fileKey = Uint8Array.from(secret.fileKey)
      try {
        const opened = await cipher.open({
          plaintextBytes: BigInt(plaintextBytes), start: BigInt(start), length: BigInt(length),
          ciphertext: ciphertext.buffer, fileKey: fileKey.buffer, noncePrefix: Uint8Array.from(secret.noncePrefix).buffer,
        })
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
