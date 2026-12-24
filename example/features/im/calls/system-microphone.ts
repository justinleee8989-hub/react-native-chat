type Listener = (room: string, enabled: boolean) => void
const listeners = new Set<Listener>()
let report: Listener | undefined

/**
 * A call's microphone, kept the same in the app's call page and the system's call banner (iOS,
 * `system-calls.ios.ts`): what the user switches in one is switched in the other.
 */
export const systemMicrophone = {
  /** Switched in the system's call banner: the call page follows. */
  changed (room: string, enabled: boolean) {
    listeners.forEach(listener => listener(room, enabled))
  },
  subscribe (listener: Listener) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
  /** Switched in the call page: the system's call banner follows, where there is one. */
  report (room: string, enabled: boolean) {
    report?.(room, enabled)
  },
  setReport (next: Listener | undefined) {
    report = next
  },
}
