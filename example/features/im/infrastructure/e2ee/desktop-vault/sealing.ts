import type { VaultHost } from './vault.ts'

/** AES-GCM under a scope's root key, imported once and never exported again. */
export function createSealing (host: Pick<VaultHost, 'rootKey' | 'removeRootKey' | 'subtle' | 'random'>) {
  const { subtle } = host
  const rootKeys = new Map<string, Promise<CryptoKey>>()
  const rootKey = (scope: string, existingState: boolean) => {
    let key = rootKeys.get(scope)
    if (!key) {
      key = host.rootKey(scope, existingState).then(async raw => {
        try {
          return await subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
        } finally {
          raw.fill(0)
        }
      })
      rootKeys.set(scope, key)
      key.catch(() => rootKeys.delete(scope))
    }
    return key
  }
  const seal = async (scope: string, existingState: boolean, aad: string, plain: Uint8Array) => {
    const iv = host.random(12)
    const data = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(aad) }, await rootKey(scope, existingState), plain as BufferSource))
    return { iv, data }
  }
  const open = async (scope: string, existingState: boolean, aad: string, iv: Uint8Array, data: Uint8Array) =>
    new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource, additionalData: new TextEncoder().encode(aad) }, await rootKey(scope, existingState), data as BufferSource))
  const removeScope = async (scope: string) => {
    rootKeys.delete(scope)
    await host.removeRootKey(scope)
  }
  const sha256 = async (bytes: Uint8Array) => new Uint8Array(await subtle.digest('SHA-256', bytes as BufferSource))
  return { seal, open, removeScope, sha256 }
}
export type Sealing = ReturnType<typeof createSealing>
