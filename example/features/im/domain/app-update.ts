/**
 * 热更新 launch tracking. An update counts as launched once the app has stayed up with it for a
 * while; until then it is pending. Two ways an update fails, both reported once:
 * - The next cold start runs something else while it is still pending: expo-updates gave up on
 *   it (it crashed before its screen appeared and was rolled back).
 * - It keeps being started and never stays up: it crashes after its screen appeared, which
 *   expo-updates does not roll back, so every cold start runs it again. One short launch may be
 *   the person closing the app; `failAfterShortLaunches` in a row is a failure.
 * The mark is kept by the app between launches. An update that crashes while its bundle is still
 * loading, before this code runs, leaves no mark: expo-updates rolls it back on the device, but
 * the server does not hear of it.
 */
export interface LaunchMark {
  updateID: string
  /** failed: already reported as a failure; it may still settle (and report a success) later. */
  state: 'pending' | 'ok' | 'failed'
  /** Cold starts with this update so far that did not settle, this one included (pending only). */
  launches?: number
}

export interface LaunchReport {
  updateID: string
  status: 'success' | 'failure'
}

/** How long an update has to stay up to count as launched. */
export const launchSettleMs = 10_000

/** Launches in a row that ended before settling, after which a pending update counts as failed. */
export const failAfterShortLaunches = 2

/**
 * At a cold start: what to report about the last launch, and the mark to keep now. `current` is
 * the update running now, or null for the build's own JavaScript.
 */
export function atColdStart (previous: LaunchMark | null, current: string | null): { reports: LaunchReport[], mark: LaunchMark | null } {
  const reports: LaunchReport[] = []
  if (previous?.state === 'pending' && previous.updateID !== current)
    reports.push({ updateID: previous.updateID, status: 'failure' })
  if (!current)
    return { reports, mark: null }
  if (previous?.updateID !== current)
    return { reports, mark: { updateID: current, state: 'pending', launches: 1 } }
  if (previous.state !== 'pending')
    return { reports, mark: previous }
  // The last launch with it ended before it settled: killed, or crashed.
  const short = previous.launches ?? 1
  if (short >= failAfterShortLaunches)
    return { reports: [{ updateID: current, status: 'failure' }], mark: { updateID: current, state: 'failed' } }
  return { reports, mark: { updateID: current, state: 'pending', launches: short + 1 } }
}

/** Once the running update has stayed up for launchSettleMs: the report and the mark to keep. */
export function settled (mark: LaunchMark | null): { report: LaunchReport | null, mark: LaunchMark | null } {
  if (!mark || mark.state === 'ok')
    return { report: null, mark }
  return { report: { updateID: mark.updateID, status: 'success' }, mark: { updateID: mark.updateID, state: 'ok' } }
}

export function parseLaunchMark (raw: string | null): LaunchMark | null {
  if (!raw)
    return null
  try {
    const value = JSON.parse(raw) as Partial<LaunchMark>
    if (typeof value.updateID !== 'string' || !(value.state === 'pending' || value.state === 'ok' || value.state === 'failed'))
      return null
    const launches = value.state === 'pending' && Number.isInteger(value.launches) && value.launches! > 0 ? value.launches : undefined
    return launches ? { updateID: value.updateID, state: value.state, launches } : { updateID: value.updateID, state: value.state }
  } catch {
    return null
  }
}

/**
 * Whether a downloaded update asks to be applied now rather than at the next cold start: the
 * release script sets `extra.urgent` in its manifest, which is signed like the rest.
 */
export function isUrgentUpdate (manifest: unknown): boolean {
  if (!manifest || typeof manifest !== 'object')
    return false
  const extra = (manifest as { extra?: unknown }).extra
  return !!extra && typeof extra === 'object' && (extra as { urgent?: unknown }).urgent === true
}

/** Foreground update checks are at least this far apart (the cold start checks on its own). */
export const foregroundCheckEveryMs = 10 * 60_000

/** A new version ready to apply: 'restart' into it (app), or 'reload' the page (browser tab). */
export type PendingUpdate = 'restart' | 'reload' | null

/** The 检查更新 row on the About page. */
export type UpdateRowStatus = 'ready' | 'checking' | 'downloading' | 'latest' | 'failed' | 'idle'

/** What a check the person started last found; null when none ran or it found an update. */
export type ManualCheck = 'checking' | 'latest' | 'failed' | null

/**
 * The row's state: a downloaded update first (whatever found it: the launch check, a foreground
 * check, or the person), then work in progress, then what the person's own check found.
 */
export function updateRowStatus ({ ready, checking, downloading, manual }: { ready: boolean, checking: boolean, downloading: boolean, manual: ManualCheck }): UpdateRowStatus {
  if (ready)
    return 'ready'
  if (downloading)
    return 'downloading'
  if (checking || manual === 'checking')
    return 'checking'
  return manual ?? 'idle'
}
