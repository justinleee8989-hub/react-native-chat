import type { EncryptedAttachmentDescriptor } from '../../domain/types'
import { encodeBytes } from '../../e2ee/binary.ts'
import { createMediaReadQueue } from './media-read-queue.ts'

export interface NativeMediaRequest { lease: string, request: string, start: number, length: number }
interface Options {
  lease: string
  media: EncryptedAttachmentDescriptor
  current: () => boolean
  read: (media: EncryptedAttachmentDescriptor, start: number, length: number, current: () => boolean, signal: AbortSignal) => Promise<ArrayBuffer>
  respond: (lease: string, request: string, bytes: string | null) => Promise<void>
  failed: () => void
}
const retryDelays = [500, 1500]
/** Only bounded authenticated bytes cross the native view bridge. Neither the
 * object URL nor its file key is passed to AVFoundation/Media3. */
export function createNativeMediaReadLease (options: Options) {
  let active = true
  let sequence = 0
  const media = { ...options.media }
  const pending = new Map<string, number>()
  const current = () => active && options.current()
  const reads = createMediaReadQueue(async (start, length, signal) => new Uint8Array(await options.read(media, start, length, current, signal)), current)
  const close = () => {
    active = false
    reads.close()
    pending.clear()
  }
  return {
    close,
    cancel (value: Pick<NativeMediaRequest, 'lease' | 'request'>) {
      if (value?.lease !== options.lease)
        return
      const operation = pending.get(value.request)
      pending.delete(value.request)
      if (operation !== undefined)
        reads.cancel(operation)
    },
    async receive (value: NativeMediaRequest) {
      if (!current() || value?.lease !== options.lease)
        return
      if (!/^[a-f0-9-]{36}$/i.test(value.request) || pending.has(value.request) || pending.size >= 2
        || !Number.isSafeInteger(value.start) || value.start < 0 || !Number.isSafeInteger(value.length) || value.length < 1 || value.length > 65536
        || value.start >= media.size || value.length > media.size - value.start) {
        close()
        options.failed()
        return
      }
      const request = { ...value }
      let operation = ++sequence
      pending.set(request.request, operation)
      let bytes: Uint8Array<ArrayBuffer> | undefined
      let handedOff = false
      try {
        // A range that fails is read again twice, a little later, before the player is told: one
        // failed request (a stale download address, a dropped connection) ended a long voice note.
        for (let attempt = 0; ; attempt++) 
          try {
            bytes = await reads.read(operation, request.start, request.length)
            break
          } catch (error) {
            if (attempt >= retryDelays.length || !current() || pending.get(request.request) !== operation)
              throw error
            await new Promise(resolve => setTimeout(resolve, retryDelays[attempt]))
            if (!current() || pending.get(request.request) !== operation)
              throw error
            operation = ++sequence
            pending.set(request.request, operation)
          }
        
        if (!current() || pending.get(request.request) !== operation)
          return
        const encoded = encodeBytes(bytes.buffer)
        bytes.fill(0)
        bytes = undefined
        // Native players may request their next range while the bridge promise
        // for this response is still pending. The authenticated read is already
        // complete, so release its slot before handing the bytes to the player.
        pending.delete(request.request)
        handedOff = true
        await options.respond(options.lease, request.request, encoded)
      } catch {
        if (current() && (handedOff || pending.get(request.request) === operation)) {
          close()
          await options.respond(options.lease, request.request, null).catch(() => {})
          options.failed()
        }
      } finally {
        bytes?.fill(0)
        if (pending.get(request.request) === operation)
          pending.delete(request.request)
      }
    },
  }
}
