import type { StartupObservation } from './startup-observation'

/** Keep the two clock domains explicit. Sampling follows the JS milestone;
 * it neither timestamps that milestone exactly nor proves screen visibility. */
export function observeStartupClock (event: StartupObservation, read: () => unknown) {
  const base = { schema: 1, phase: event.phase, jsAtMs: event.atMs }
  try {
    const value = read()
    if (value && typeof value === 'object') {
      const { processID, processStartedAtMs, sampledAtMs, debuggable } = value as Record<string, unknown>
      if (typeof processID === 'number' && Number.isSafeInteger(processID) && processID > 0
        && typeof processStartedAtMs === 'number' && Number.isSafeInteger(processStartedAtMs) && processStartedAtMs >= 0
        && typeof sampledAtMs === 'number' && Number.isSafeInteger(sampledAtMs) && sampledAtMs >= processStartedAtMs
        && typeof debuggable === 'boolean')
        return { ...base, status: 'observed', clock: 'android-elapsed-realtime', processID, processStartedAtMs, sampledAtMs, debuggable }
    }
  } catch {
    // A missing or failed optional bridge must not prevent navigation.
  }
  return { ...base, status: 'unavailable' }
}
