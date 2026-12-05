import type { EncryptedAttachmentDescriptor } from '../../../domain/types.ts'
import { ciphertextSize } from '../attachment-object.ts'
import { readAuthenticatedMediaRange, type MediaRangeFetch, type MediaRangePlan } from '../media-range-reader.ts'
import { authenticatedMediaResponse } from './media-stream.ts'
import { dropPreview, previewFetch } from './preview-cache.ts'

/** Supplied by the initialized wasm-bindgen module in the encryption worker. */
export interface WasmMediaBindings {
  planAttachmentRange: (total: bigint, start: bigint, length: bigint) => MediaRangePlan & { free: () => void }
  openAttachmentRange: (total: bigint, start: bigint, length: bigint, ciphertext: Uint8Array, key: Uint8Array, nonce: Uint8Array, kind: number) => Uint8Array
}

export function createWebMediaReader (bindings: WasmMediaBindings) {
  if (typeof window !== 'undefined' || !globalThis.isSecureContext)
    throw new Error('Encrypted media requires a secure browser worker')
  return (
    media: EncryptedAttachmentDescriptor, start: number, length: number,
    current: () => boolean, signal?: AbortSignal, role: 'original' | 'thumbnail' = 'original',
    /** A thumbnail's URL as its message names it: its ciphertext is kept under it (`previewFetch`). */
    previewKey?: string
  ): Promise<ArrayBuffer> => {
    if (role !== 'original' && role !== 'thumbnail')
      throw new Error('Invalid media purpose')
    if (role === 'thumbnail' && (!media.thumb || !Number.isSafeInteger(media.thumbSize) || media.thumbSize! < 1 || media.thumbSize! > 2097152))
      throw new Error('Invalid thumbnail descriptor')
    const selected = role === 'thumbnail' ? { ...media, url: media.thumb!, size: media.thumbSize! } : media
    const purpose = role === 'original' ? 0 : media.thumbPurpose === 'cover' ? 2 : 1
    const network: MediaRangeFetch = (url, options) => fetch(url, { ...options, cache: 'no-store', redirect: 'error', referrerPolicy: 'no-referrer' })
    const kept = role === 'thumbnail' && previewKey ? previewKey : undefined
    return readAuthenticatedMediaRange({
      fetch: kept ? previewFetch(kept, ciphertextSize(selected.size), network) : network,
      cipher: async () => ({
        plan: (total, offset, size) => {
          const plan = bindings.planAttachmentRange(total, offset, size)
          try {
            return { start: plan.start, end: plan.end, total: plan.total }
          } finally {
            plan.free()
          }
        },
        open: async request => {
          const opened = bindings.openAttachmentRange(
            request.plaintextBytes, request.start, request.length, new Uint8Array(request.ciphertext),
            new Uint8Array(request.fileKey), new Uint8Array(request.noncePrefix), purpose
          )
          try {
            return Uint8Array.from(opened).buffer
          } finally {
            opened.fill(0)
          }
        },
      }),
    }, selected, start, length, current, signal).catch(async error => {
      if (kept && current() && !signal?.aborted)
        await dropPreview(kept)
      throw error
    })
  }
}

/** Invoked only after the media route has authorized its owning client. */
export function createWebMediaResponse (bindings: WasmMediaBindings) {
  const read = createWebMediaReader(bindings)
  return (media: EncryptedAttachmentDescriptor, request: Pick<Request, 'method' | 'headers' | 'signal'>, current: () => boolean): Response => authenticatedMediaResponse({
    size: media.size,
    mime: media.mime,
    current,
    read: (start, length, signal) => read(media, start, length, current, signal),
  }, request)
}
