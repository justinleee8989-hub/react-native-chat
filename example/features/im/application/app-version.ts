import { Linking, Platform } from 'react-native'
import { type ReleasedVersion, type UpgradePrompt, upgradePrompt, versionCheckEveryMs } from '../domain/app-version'
import { storage } from '../infrastructure/storage/storage'
import { appVersion } from '../shared/app-info'
import type { DesktopPlatform } from '../shared/desktop-app'
import { diagnostic } from '../shared/diagnostics'
import { valueStore } from '../shared/value-store'
import { postChat as post } from './chat-post'
import { subscribeForeground } from './foreground'

/**
 * 整包升级: asks the chat server for the newest build of this platform at start and when the app
 * comes back to the front (at most every few hours), and keeps what to ask the person. The
 * version table is the one the admin console keeps (/application/latest_version); its platform
 * names are `ios` and `android`.
 */

const skippedKey = 'xim-app-version-skipped-v1'
const prompt = valueStore<UpgradePrompt>({ kind: 'none' })
let started = false
let lastCheck = 0

// What is asked about: this build's platform and version. The desktop app (an Electron shell
// around the web build) asks as `mac` with the shell's own version, when it cannot update itself.
let target: { platform: string, version: string } = { platform: Platform.OS, version: appVersion }

/**
 * Every release of a platform. The table is ordered by when releases were added, not by version,
 * so a required release anywhere in it counts; read page by page (bounded) up to its total.
 */
async function releases (platform: string): Promise<ReleasedVersion[]> {
  const size = 100
  const all: ReleasedVersion[] = []
  for (let pageNumber = 1; pageNumber <= 20; pageNumber++) {
    const page = await post<{ total?: number, versions?: ReleasedVersion[] }>('/application/page_versions', { platform: [platform], pagination: { pageNumber, showNumber: size } })
    const versions = page?.versions ?? []
    all.push(...versions)
    if (versions.length < size || all.length >= Number(page?.total ?? 0))
      break
  }
  return all
}

async function check () {
  const { platform, version } = target
  try {
    const [latest, released, skipped] = await Promise.all([
      post<{ version?: ReleasedVersion }>('/application/latest_version', { platform }),
      // Required releases between this build and the newest one make the upgrade required too.
      releases(platform),
      storage.getItem(skippedKey).catch(() => null),
    ])
    prompt.set(upgradePrompt(version, latest?.version ?? null, released, skipped))
  } catch (error) {
    // Offline or the server cannot say: nothing to ask now, the next check tries again.
    diagnostic('app-version', { check: 'failed', error: String(error) })
  }
}

/**
 * Once, at app start. Native apps only, or the desktop app when it cannot update itself (pass
 * its platform and version). A web page is replaced by reloading instead.
 */
export function startVersionChecks (desktop?: { platform: DesktopPlatform, version: string }) {
  if (started || (!desktop && Platform.OS !== 'ios' && Platform.OS !== 'android'))
    return
  if (desktop)
    target = desktop
  started = true
  lastCheck = Date.now()
  void check()
  subscribeForeground(() => {
    if (Date.now() - lastCheck < versionCheckEveryMs)
      return
    lastCheck = Date.now()
    void check()
  })
}

export const useUpgradePrompt = prompt.useValue

/** Puts off an optional upgrade: that version is not offered again, a newer one will be. */
export function skipUpgrade () {
  const current = prompt.get()
  if (current.kind !== 'optional')
    return
  void storage.setItem(skippedKey, current.version).catch(() => {})
  prompt.set({ kind: 'none' })
}

/** Opens the store page or the download. Returns false if the system cannot open it. */
export async function openUpgrade (): Promise<boolean> {
  const current = prompt.get()
  if (current.kind === 'none')
    return false
  try {
    await Linking.openURL(current.url)
    return true
  } catch (error) {
    diagnostic('app-version', { open: 'failed', error: String(error) })
    return false
  }
}
