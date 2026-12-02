import { readStartupClock } from '../../../modules/xim-startup-clock'
import { diagnostic, diagnosticsEnabled } from '../shared/diagnostics'
import { observeStartupClock } from './startup-clock-observation'
import { createStartupObservation } from './startup-observation'

// This observer does not expose a global command surface or produce a passing
// performance sample. Device drivers must establish cold start and visibility.
export const startupDiagnostics = createStartupObservation(diagnosticsEnabled,
  () => performance.now(), event => {
    const clock = observeStartupClock(event, readStartupClock)
    diagnostic('IMStartup', { ...event })
    diagnostic('IMStartupClock', clock)
  })
