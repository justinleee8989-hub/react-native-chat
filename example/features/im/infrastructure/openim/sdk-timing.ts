import { diagnostic, diagnosticsEnabled } from '../../shared/diagnostics'

// Opt-in Release diagnostics (shared/diagnostics.ts): how long each SDK call takes, by method name
// only (no arguments, results or IDs). Each line: [IMSdk] {"call","ms","ok","atMs"}.
const skipped = new Set(['constructor', 'invoke', 'on', 'off', 'once', 'emit', 'addListener', 'removeListener', 'removeAllListeners'])

export function timeSDKCalls (sdk: object) {
  if (!diagnosticsEnabled)
    return
  const target = sdk as Record<string, unknown>
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  for (let proto = Object.getPrototypeOf(sdk); proto && proto !== Object.prototype; proto = Object.getPrototypeOf(proto))
    for (const name of Object.getOwnPropertyNames(proto)) {
      const method = target[name]
      if (skipped.has(name) || typeof method !== 'function' || Object.prototype.hasOwnProperty.call(target, name))
        continue
      target[name] = (...args: unknown[]) => {
        const start = now()
        const done = (ok: boolean) => diagnostic('IMSdk', { call: name, ms: Math.round(now() - start), ok, atMs: Math.round(start) })
        const result = (method as (...values: unknown[]) => unknown).apply(sdk, args)
        if (result instanceof Promise)
          result.then(() => done(true), () => done(false))
        return result
      }
    }
  // When the connection comes and goes, to line the calls up against it: [IMConn] {"event","atMs"}.
  const on = target.on as ((event: string, listener: () => void) => void) | undefined
  for (const event of ['onConnecting', 'onConnectSuccess', 'onConnectFailed', 'onSyncServerStart', 'onSyncServerFinish', 'onSyncServerFailed'])
    on?.call(sdk, event, () => diagnostic('IMConn', { event, atMs: Math.round(now()) }))
}
