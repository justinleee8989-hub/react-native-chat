import { fetch } from 'expo/fetch'
import type { EncryptedAttachmentDescriptor } from '../../domain/types'
import { createMediaObjectAccess } from './media-object-access'
import { readAuthenticatedMediaRange } from './media-range-reader'
import { runNativeMediaWork } from './native-media-work'

export function readEncryptedMediaRange (
  media: EncryptedAttachmentDescriptor, start: number, length: number,
  current: () => boolean, signal?: AbortSignal
): Promise<ArrayBuffer> {
  return readAuthenticatedMediaRange({
    fetch: (url, init) => fetch(url, { ...init, headers: { ...init.headers, 'Cache-Control': 'no-store' }, redirect: 'error' }),
    cipher: async () => {
      const bindings = await import('@xim/e2ee')
      return {
        plan: bindings.planAttachmentRange,
        open: (request, reading) => runNativeMediaWork(() => bindings.openAttachmentRange({ ...request, kind: bindings.AttachmentKind.Original }), current, reading),
      }
    },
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
