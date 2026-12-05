import type { EncryptedAttachmentDescriptor } from '../../../domain/types.ts'
import type { KeysPort } from '../group-keys/keys-port.ts'
import { keyMethods, keysCancelType, keysReplyType, keysRequestType, readMediaMethod, sealMediaMethod } from './keys-worker.ts'

type Port = Pick<Worker, 'addEventListener' | 'postMessage' | 'terminate'>

/** The page side of the keys worker: every KeysPort call becomes one request. */
export function openKeysWorker (worker: Port) {
  let next = 1
  let closed = false
  const pending = new Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>()
  const stopAll = () => {
    for (const waiting of pending.values())
      waiting.reject(new Error('The encryption worker stopped'))
    pending.clear()
  }
  worker.addEventListener('message', (event: MessageEvent) => {
    const reply = event.data as { type?: unknown, id?: unknown, ok?: unknown, value?: unknown, error?: unknown }
    if (reply?.type !== keysReplyType || typeof reply.id !== 'number')
      return
    const waiting = pending.get(reply.id)
    if (!waiting)
      return
    pending.delete(reply.id)
    if (reply.ok === true)
      waiting.resolve(reply.value)
    else
      waiting.reject(new Error(typeof reply.error === 'string' ? reply.error : 'Invalid'))
  })
  worker.addEventListener('error', stopAll)
  const send = (method: string, args: unknown[], signal?: AbortSignal) => new Promise<any>((resolve, reject) => {
    if (closed || signal?.aborted)
      return reject(new Error(closed ? 'The encryption worker stopped' : 'Cancelled'))
    const id = next++
    pending.set(id, { resolve, reject })
    signal?.addEventListener('abort', () => {
      if (pending.delete(id)) {
        worker.postMessage({ type: keysCancelType, id })
        reject(new Error('Cancelled'))
      }
    }, { once: true })
    worker.postMessage({ type: keysRequestType, id, method, args })
  })
  const port = Object.fromEntries(keyMethods.map(method => [method, (...args: unknown[]) => send(method, args)])) as unknown as KeysPort
  return {
    keys: port,
    /** Decrypt part of an attachment whose URL is already authorized. */
    async readMedia (media: EncryptedAttachmentDescriptor, start: number, length: number, role: 'original' | 'thumbnail' = 'original', signal?: AbortSignal, previewKey?: string) {
      const value: unknown = await send(readMediaMethod, [media, start, length, role, previewKey], signal)
      if (!(value instanceof ArrayBuffer))
        throw new Error('Invalid media response')
      return new Uint8Array(value)
    },
    /** Seal one attachment chunk; the worker gets its own copies of the key and plaintext. */
    async sealMedia (total: number, index: number, plaintext: Uint8Array, key: Uint8Array, noncePrefix: Uint8Array, purpose: 0 | 1 | 2) {
      const value: unknown = await send(sealMediaMethod, [total, index, plaintext.slice(), key.slice(), noncePrefix.slice(), purpose])
      if (!(value instanceof ArrayBuffer))
        throw new Error('Invalid attachment chunk')
      return new Uint8Array(value)
    },
    close () {
      closed = true
      worker.terminate()
      stopAll()
    },
  }
}
