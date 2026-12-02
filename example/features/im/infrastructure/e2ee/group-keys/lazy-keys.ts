import type { KeysPort } from './keys-port.ts'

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
    get: (_, name) => async (...args: unknown[]) => {
      const keys = await port()
      return (keys[name as keyof KeysPort] as (...values: unknown[]) => unknown)(...args)
    },
  })
}
