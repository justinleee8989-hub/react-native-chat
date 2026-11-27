/**
 * 整包升级: a new build of the app (one an OTA update cannot carry, since it changes native code).
 * The server's version table (/application/latest_version, kept by the admin console) names the
 * newest build per platform, where to get it and whether it is required. An optional upgrade can
 * be put off; a required one blocks the app until the person installs it.
 */
export interface ReleasedVersion {
  version: string
  url: string
  text: string
  force: boolean
  hot?: boolean
}

export type UpgradePrompt =
  | { kind: 'none' }
  | { kind: 'optional' | 'forced', version: string, url: string, text: string }

/** Compares dotted versions number by number ("1.10.0" > "1.9.2"; "1.2" = "1.2.0"); a leading v is ignored. */
export function compareVersions (a: string, b: string): number {
  const parts = (v: string) => v.trim().replace(/^v/i, '').split(/[.+-]/).map(p => Number.parseInt(p, 10))
  const x = parts(a)
  const y = parts(b)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (Number.isFinite(x[i]) ? x[i] : 0) - (Number.isFinite(y[i]) ? y[i] : 0)
    if (d)
      return Math.sign(d)
  }
  return 0
}

export function validVersion (v: unknown): v is string {
  return typeof v === 'string' && /^v?\d+(\.\d+){0,3}$/i.test(v.trim())
}

/** Where the app may send the person: the App Store, a store app on Android, or an https download. */
export function safeDownloadURL (url: unknown): url is string {
  if (typeof url !== 'string')
    return false
  return /^(https:\/\/|itms-apps:\/\/|market:\/\/)\S+$/i.test(url.trim())
}

/**
 * What to ask, given the running build's version, the newest release, and any release that is
 * required (a required release newer than the running build makes the upgrade required, even when
 * the newest one is optional). Entries marked hot are the old in-place updates, not builds.
 * `skipped` is the version the person last put off; that version is not offered again.
 */
export function upgradePrompt (current: string, latest: ReleasedVersion | null, required: ReleasedVersion[] = [], skipped: string | null = null): UpgradePrompt {
  if (!latest || latest.hot || !validVersion(latest.version) || !safeDownloadURL(latest.url) || !validVersion(current))
    return { kind: 'none' }
  if (compareVersions(latest.version, current) <= 0)
    return { kind: 'none' }
  const forced = latest.force || required.some(r => !r.hot && r.force && validVersion(r.version) && compareVersions(r.version, current) > 0)
  if (!forced && skipped && compareVersions(skipped, latest.version) >= 0)
    return { kind: 'none' }
  return { kind: forced ? 'forced' : 'optional', version: latest.version.trim(), url: latest.url.trim(), text: (latest.text || '').trim() }
}

/** How often a running app asks again, when it comes back to the front. */
export const versionCheckEveryMs = 6 * 60 * 60 * 1000
