/**
 * Web app versions. Each web release is exported with its own build ID (EXPO_PUBLIC_XIM_WEB_BUILD)
 * and publishes the same ID in /version.json next to index.html, which the host must not cache.
 * A page whose build differs from the served one is out of date and asks to be reloaded.
 */
export interface WebVersion {
  build: string
  version?: string
}

const buildPattern = /^[A-Za-z0-9._-]{1,64}$/

function validBuild (value: unknown): value is string {
  return typeof value === 'string' && buildPattern.test(value)
}

export function parseWebVersion (value: unknown): WebVersion | null {
  if (!value || typeof value !== 'object')
    return null
  const { build, version } = value as Record<string, unknown>
  if (!validBuild(build))
    return null
  return typeof version === 'string' ? { build, version } : { build }
}

/** Whether the served build replaces the running one. Without a build of its own (development) a page never asks. */
export function servedNewerBuild (running: string, served: WebVersion | null): boolean {
  return validBuild(running) && !!served && served.build !== running
}

/** How often an open page asks, besides when it comes back to the front. */
export const webVersionCheckEveryMs = 10 * 60 * 1000

/** What the desktop app's updater says (window.ximDesktopUpdates, see example/desktop-updates). */
export type DesktopUpdateStatus = 'idle' | 'checking' | 'downloading' | 'downloaded' | 'unsupported'

export interface DesktopUpdateState {
  status: DesktopUpdateStatus
  version?: string
}

export function parseDesktopState (value: unknown): DesktopUpdateState | null {
  if (!value || typeof value !== 'object')
    return null
  const { status, version } = value as Record<string, unknown>
  if (!['idle', 'checking', 'downloading', 'downloaded', 'unsupported'].includes(status as string))
    return null
  return typeof version === 'string' ? { status: status as DesktopUpdateStatus, version } : { status: status as DesktopUpdateStatus }
}
