import { type ManualCheck, type PendingUpdate, updateRowStatus, type UpdateRowStatus } from '../domain/app-update'
import {
  type DesktopUpdateState, type DesktopUpdateStatus, parseDesktopState, parseWebVersion, servedNewerBuild, webVersionCheckEveryMs,
} from '../domain/web-version'
import { desktopPlatform } from '../shared/desktop-app'
import { valueStore } from '../shared/value-store'
import { isDesktopApp } from '../ui/desktopApp'
import { startVersionChecks } from './app-version'
import { subscribeForeground } from './foreground'

/**
 * Updates of the web build, which expo-updates does not do.
 * - In a browser tab: the page polls /version.json (served uncached next to index.html) and,
 *   when the host serves a different build, asks to reload.
 * - In the desktop app: its updater downloads new builds of the whole app; the page shows when
 *   one is ready and restarts into it. An app that cannot update itself (not signed with a
 *   Developer ID, or on Windows by its publisher) falls back to the "download the new version"
 *   prompt for its platform (mac or windows).
 */

interface DesktopUpdates {
  version: number
  get: () => Promise<unknown>
  subscribe: (listener: (state: unknown) => void) => () => void
  restart: () => Promise<boolean>
  /** Newer shells: check now; resolves to the state after the check, failed when it could not. */
  check?: () => Promise<unknown>
}

const runningBuild = process.env.EXPO_PUBLIC_XIM_WEB_BUILD ?? ''
const pending = valueStore<PendingUpdate>(null)
const desktopStatus = valueStore<DesktopUpdateStatus | null>(null)
const manual = valueStore<ManualCheck>(null)
let started = false
let lastCheck = 0

function desktopUpdates (): DesktopUpdates | null {
  const bridge = (globalThis as { ximDesktopUpdates?: DesktopUpdates }).ximDesktopUpdates
  return isDesktopApp && bridge?.version === 1 ? bridge : null
}

function onDesktopState (state: DesktopUpdateState | null) {
  if (!state)
    return
  desktopStatus.set(state.status)
  if (state.status === 'downloaded')
    pending.set('restart')
  else if (state.status === 'unsupported' && state.version)
    startVersionChecks({ platform: desktopPlatform, version: state.version })
}

/** Whether the host serves a newer build; null when it could not tell (offline). */
async function checkWebVersion (): Promise<boolean | null> {
  try {
    const response = await fetch(`${globalThis.location.origin}/version.json?t=${Date.now()}`, { cache: 'no-store' })
    if (!response.ok)
      return null
    const newer = servedNewerBuild(runningBuild, parseWebVersion(await response.json()))
    if (newer)
      pending.set('reload')
    return newer
  } catch {
    // Offline: the next check asks again.
    return null
  }
}

export function startAppUpdates () {
  if (started || typeof window === 'undefined')
    return
  started = true
  const desktop = desktopUpdates()
  if (desktop) {
    desktop.subscribe(state => onDesktopState(parseDesktopState(state)))
    void desktop.get().then(state => onDesktopState(parseDesktopState(state))).catch(() => {})
    return
  }
  if (isDesktopApp || !runningBuild)
    return
  lastCheck = Date.now()
  void checkWebVersion()
  // Not while the tab is hidden (coming back to the front checks), nor once a reload is asked for.
  const poll = () => {
    if (pending.get() || globalThis.document?.hidden || Date.now() - lastCheck < webVersionCheckEveryMs / 2)
      return
    lastCheck = Date.now()
    void checkWebVersion()
  }
  setInterval(poll, webVersionCheckEveryMs)
  subscribeForeground(poll)
}

/** A new version is ready: 'restart' (desktop app) or 'reload' (browser tab). */
export const usePendingUpdate = pending.useValue

export async function applyUpdate () {
  if (pending.get() === 'restart') {
    const desktop = desktopUpdates()
    if (!desktop || !await desktop.restart())
      throw new Error('The desktop update is not ready')
    return
  }
  globalThis.location.reload()
}

/**
 * The About page's 检查更新 row. Null where this build cannot update itself: a desktop app
 * without a Developer ID signature (it gets the download prompt instead), or a development web
 * build.
 */
export function useUpdateStatus (): UpdateRowStatus | null {
  const ready = !!pending.useValue()
  const desktop = desktopStatus.useValue()
  const check = manual.useValue()
  if (desktopUpdates()) {
    if (!desktop || desktop === 'unsupported')
      return null
    return updateRowStatus({ ready, checking: desktop === 'checking', downloading: desktop === 'downloading', manual: check })
  }
  if (isDesktopApp || !runningBuild)
    return null
  return updateRowStatus({ ready, checking: false, downloading: false, manual: check })
}

/** The person asked from the About page: check now. */
export async function checkForUpdate () {
  if (manual.get() === 'checking')
    return
  const desktop = desktopUpdates()
  manual.set('checking')
  if (desktop) {
    try {
      const raw = await (desktop.check ? desktop.check() : desktop.get())
      const state = parseDesktopState(raw)
      onDesktopState(state)
      const failed = !state || (raw as { failed?: unknown }).failed === true
      // An older shell cannot check on request: it only says where it is, which is no "latest".
      manual.set(failed ? 'failed' : desktop.check && state.status === 'idle' ? 'latest' : null)
    } catch {
      manual.set('failed')
    }
    return
  }
  lastCheck = Date.now()
  const newer = await checkWebVersion()
  manual.set(newer === null ? 'failed' : newer ? null : 'latest')
}

/** 关于 shows OTA update IDs; a web build has none. */
export function runningCode (): { updateID: string | null } | null {
  return null
}
