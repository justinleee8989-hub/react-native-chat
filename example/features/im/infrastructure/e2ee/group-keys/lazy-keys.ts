import type { KeysPort } from './keys-port.ts'

// Methods only a key vault has (keys-port.ts). Callers test whether they exist, and the native
// module never has them: the proxy must not offer them, or every caller takes the vault's path and
// calls a method that is not there (group keys never opened on the phones, 2026-12-28).
const vaultOnly: ReadonlySet<PropertyKey> = new Set<keyof KeysPort>(['revealRecoveryCode', 'groupKeyCommitment'])

/** A KeysPort whose implementation loads on first use (the native module is large). */
export function lazyKeys (load: () => Promise<KeysPort>): KeysPort {
  let pending: Promise<KeysPort> | undefined
  const port = () => {
    pending ??= load().catch(error => {
      pending = undefined
      throw error
    })
    return pending
  }
  return new Proxy({} as KeysPort, {
    get: (_, name) => vaultOnly.has(name) ? undefined : async (...args: unknown[]) => {
      const keys = await port()
      return (keys[name as keyof KeysPort] as (...values: unknown[]) => unknown)(...args)
    },
  })
}
