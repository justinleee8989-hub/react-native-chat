import { fetch } from 'expo/fetch'
import type { EncryptedAttachmentDescriptor } from '../../domain/types'
import type { AttachmentRole } from './attachment.native'
import { createMediaObjectAccess } from './media-object-access'
import { readAuthenticatedMediaRange, type MediaRangeCipher } from './media-range-reader'
import { runNativeMediaWork } from './native-media-work'

/**
 * The native range cipher for one kind of attachment key: what a range of plaintext needs of the
 * ciphertext (`plan`), and opening it on the shared media worker (`open`). Range reads over the
 * network and pictures opened in memory from a downloaded file both go through it.
 */
export async function nativeRangeCipher (role: AttachmentRole, current: () => boolean): Promise<MediaRangeCipher> {
  const bindings = await import('@xim/e2ee')
  const kind = { original: bindings.AttachmentKind.Original, thumbnail: bindings.AttachmentKind.Thumbnail, cover: bindings.AttachmentKind.Cover }[role]
  return {
    plan: bindings.planAttachmentRange,
    open: (request, signal) => runNativeMediaWork(() => bindings.openAttachmentRange({ ...request, kind }), current, signal),
  }
}

export function readEncryptedMediaRange (
  media: EncryptedAttachmentDescriptor, start: number, length: number,
  current: () => boolean, signal?: AbortSignal
): Promise<ArrayBuffer> {
  return readAuthenticatedMediaRange({
    fetch: (url, init) => fetch(url, { ...init, headers: { ...init.headers, 'Cache-Control': 'no-store' }, redirect: 'error' }),
    cipher: () => nativeRangeCipher('original', current),
  }, media, start, length, current, signal)
}

/** Bind the object lookup to this player's account and configured API. */
export function createEncryptedMediaReader (apiURL: string, token: string, current: () => boolean) {
  const resolve = createMediaObjectAccess({ apiURL, token, current, fetch })
  return async (media: EncryptedAttachmentDescriptor, start: number, length: number, reading: () => boolean, signal: AbortSignal) => {
    const resolved = await resolve(media, 'original', signal)
    if (!reading())
      throw new Error('Encrypted media request is no longer active')
    return readEncryptedMediaRange(resolved, start, length, () => current() && reading(), signal)
  }
}
