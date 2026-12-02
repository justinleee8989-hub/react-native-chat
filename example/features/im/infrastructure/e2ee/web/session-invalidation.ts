/** Notify account-owned consumers synchronously before asynchronous shutdown.
 * One broken UI callback must not prevent other calls/media from stopping.
 */
export function createSessionInvalidation (current: () => boolean, report: () => void) {
  const listeners = new Set<() => void>()
  const invoke = (listener: () => void) => {
    try {
      listener()
    } catch {
      // Diagnostics cannot become a dependency of shutting down other consumers.
      try {
        report()
      } catch {}
    }
  }
  return {
    subscribe (listener: () => void) {
      if (!current()) {
        invoke(listener)
        return () => {}
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    invalidate () {
      const selected = [...listeners]
      listeners.clear()
      for (const listener of selected)
        invoke(listener)
    },
  }
}
