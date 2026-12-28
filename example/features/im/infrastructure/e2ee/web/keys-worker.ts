import type { EncryptedAttachmentDescriptor } from '../../../domain/types.ts'
import type { KeysPort } from '../group-keys/keys-port.ts'
import { wasmKeys, type WasmKeys } from '../group-keys/wasm-keys.ts'
import { createWebMediaReader, type WasmMediaBindings } from './media-range.ts'

/** The key functions run in their own worker so the recovery-code key derivation (about a
 * second) never blocks the page. Requests name a KeysPort method, or read a range of an
 * encrypted attachment; nothing else is callable. */
export const keysRequestType = 'xim:e2ee:keys-request'
export const keysReplyType = 'xim:e2ee:keys-reply'
export const keysCancelType = 'xim:e2ee:keys-cancel'
export const keyMethods = [
  'generateKey', 'generateSecret', 'publicKey', 'signingPublic', 'signSessionApproval', 'wrapGroupKey', 'unwrapGroupKey', 'encryptMessage', 'decryptMessage', 'callKey',
  'accountPublic', 'newAccount', 'sealSecrets', 'openSecrets', 'rotateAek', 'signAek', 'verifyAek', 'certifyDevice', 'verifyDevice',
  'signDeviceRevocation', 'verifyDeviceRevocation', 'pairingBegin', 'pairingInspect', 'pairingApprove', 'pairingFinish',
] as const satisfies readonly (keyof KeysPort)[]
export const readMediaMethod = 'readMedia'
export const sealMediaMethod = 'sealMedia'

interface Scope { addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void, postMessage: (message: unknown, transfer?: Transferable[]) => void }

interface WasmSealBindings { sealAttachmentChunk: (total: bigint, index: number, plaintext: Uint8Array, key: Uint8Array, nonce: Uint8Array, kind: number) => Uint8Array }

export function serveKeys (scope: Scope, init: () => Promise<unknown>, wasm: WasmKeys & WasmMediaBindings & WasmSealBindings) {
  let ready: Promise<{ port: KeysPort, media: ReturnType<typeof createWebMediaReader> }> | undefined
  const reads = new Map<number, AbortController>()
  scope.addEventListener('message', event => {
    const request = event.data as { type?: unknown, id?: unknown, method?: unknown, args?: unknown }
    if (request?.type === keysCancelType && typeof request.id === 'number') {
      reads.get(request.id)?.abort()
      return
    }
    if (request?.type !== keysRequestType || typeof request.id !== 'number' || !Array.isArray(request.args)
      || (request.method !== readMediaMethod && request.method !== sealMediaMethod && !(keyMethods as readonly unknown[]).includes(request.method)))
      return
    const { id, args } = request
    ready ??= init().then(() => ({ port: wasmKeys(wasm), media: createWebMediaReader(wasm) }))
    let work: Promise<unknown>
    if (request.method === readMediaMethod) {
      const [media, start, length, role, previewKey] = args as [EncryptedAttachmentDescriptor, number, number, 'original' | 'thumbnail', string | undefined]
      const controller = new AbortController()
      reads.set(id, controller)
      work = ready.then(({ media: read }) => read(media, start, length, () => !controller.signal.aborted, controller.signal, role, typeof previewKey === 'string' ? previewKey : undefined))
        .finally(() => reads.delete(id))
    } else if (request.method === sealMediaMethod) {
      const [total, index, plaintext, key, nonce, purpose] = args as [number, number, Uint8Array, Uint8Array, Uint8Array, number]
      work = ready.then(() => {
        const sealed = wasm.sealAttachmentChunk(BigInt(total), index, plaintext, key, nonce, purpose)
        try {
          return Uint8Array.from(sealed).buffer
        } finally {
          sealed.fill(0)
        }
      }).finally(() => {
        plaintext.fill(0)
        key.fill(0)
      })
    } else {
      const method = request.method as typeof keyMethods[number]
      work = ready.then(({ port }) => (port[method] as (...values: unknown[]) => Promise<unknown>)(...args))
    }
    work.then(
      value => scope.postMessage({ type: keysReplyType, id, ok: true, value }, value instanceof ArrayBuffer ? [value] : []),
      error => scope.postMessage({ type: keysReplyType, id, ok: false, error: error instanceof Error ? error.message : 'Invalid' })
    )
  })
}
