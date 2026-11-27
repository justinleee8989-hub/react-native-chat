import * as Updates from 'expo-updates'
import {
  atColdStart, foregroundCheckEveryMs, isUrgentUpdate, type LaunchMark, type LaunchReport, launchSettleMs, type ManualCheck, parseLaunchMark,
  type PendingUpdate, settled, updateRowStatus, type UpdateRowStatus,
} from '../domain/app-update'
import { storage } from '../infrastructure/storage/storage'
import { diagnostic } from '../shared/diagnostics'
import { ServerError } from '../shared/product-error'
import { valueStore } from '../shared/value-store'
import { postChat } from './chat-post'
import { deviceID } from './device-id'
import { subscribeForeground } from './foreground'

/**
 * 热更新 (expo-updates). The native side checks at every cold start without waiting
 * (fallbackToCacheTimeout 0) and downloads in the background; what it gets runs from the next
 * cold start. Only updates signed with the release key are accepted (the certificate is built
 * into the app). Here: a check each time the app comes back to the front, the launch reports the
 * server keeps per update, and whether a downloaded update asks for a restart now.
 */

const markKey = 'xim-app-update-launch-v1'
const reportsKey = 'xim-app-update-reports-v1'
/** The chat server's errCode for a request it turns down as malformed (openimsdk errs.ArgsError). */
const argsError = 1001
let started = false
let lastCheck = 0
let flushing: Promise<void> | undefined
// Changes to the queue run one at a time, so adding and removing never write over each other.
let queueChanges: Promise<unknown> = Promise.resolve()
const manual = valueStore<ManualCheck>(null)

async function saveMark (mark: LaunchMark | null) {
  await (mark ? storage.setItem(markKey, JSON.stringify(mark)) : storage.removeItem(markKey)).catch(() => {})
}

async function queued (): Promise<LaunchReport[]> {
  try {
    const value = JSON.parse(await storage.getItem(reportsKey) || '[]') as unknown
    return Array.isArray(value) ? value as LaunchReport[] : []
  } catch {
    return []
  }
}

function changeQueue (change: (reports: LaunchReport[]) => LaunchReport[]): Promise<void> {
  const next = queueChanges.then(async () => {
    const left = change(await queued())
    await (left.length ? storage.setItem(reportsKey, JSON.stringify(left)) : storage.removeItem(reportsKey)).catch(() => {})
  })
  queueChanges = next.catch(() => {})
  return next
}

async function queue (reports: LaunchReport[]) {
  if (reports.length)
    await changeQueue(now => [...now, ...reports].slice(-20))
}

async function send (report: LaunchReport) {
  try {
    await postChat('/app_update/launch', { updateId: report.updateID, deviceId: await deviceID(), status: report.status })
  } catch (error) {
    // Turned down as malformed (ArgsError) is as good as sent: sending it again changes nothing.
    // Any other error code is the server failing for now (errCode 500), so it is sent again.
    if (!(error instanceof ServerError && error.errCode === argsError))
      throw error
  }
}

/** Sends what is queued; what cannot be sent now stays for the next try. */
function flush () {
  flushing ??= (async () => {
    const reports = await queued()
    const sent = new Set<LaunchReport>()
    for (const report of reports)
      await send(report).then(() => sent.add(report), () => {})
    // What was queued while sending stays queued.
    if (sent.size)
      await changeQueue(now => now.filter(report => ![...sent].some(done => done.updateID === report.updateID && done.status === report.status)))
  })().finally(() => {
    flushing = undefined
  })
  return flushing
}

/**
 * Asks the server and downloads what it has: an update, or a rollback directive (fetched like
 * an update, it takes effect the same way). Whether anything was downloaded.
 */
async function fetchNew (): Promise<boolean> {
  const result = await Updates.checkForUpdateAsync()
  if (!result.isAvailable && !result.isRollBackToEmbedded)
    return false
  await Updates.fetchUpdateAsync()
  return true
}

async function checkInBackground () {
  try {
    await fetchNew()
  } catch (error) {
    // Offline, or an update that failed its signature check: the app goes on with what it runs.
    diagnostic('app-update', { check: 'failed', error: String(error) })
  }
}

/** Once, at app start. Does nothing in development builds, where expo-updates is off. */
export function startAppUpdates () {
  if (started || !Updates.isEnabled)
    return
  started = true
  lastCheck = Date.now()
  void (async () => {
    const previous = parseLaunchMark(await storage.getItem(markKey).catch(() => null))
    const { reports, mark } = atColdStart(previous, Updates.isEmbeddedLaunch ? null : Updates.updateId)
    await saveMark(mark)
    await queue(reports)
    void flush()
    setTimeout(() => {
      const done = settled(mark)
      if (done.report)
        // After a flush still running, so this report goes now rather than at the next one.
        void saveMark(done.mark).then(() => queue([done.report!])).then(() => flushing).then(flush)
    }, launchSettleMs)
  })()
  subscribeForeground(() => {
    void flush()
    if (Date.now() - lastCheck < foregroundCheckEveryMs)
      return
    lastCheck = Date.now()
    void checkInBackground()
  })
}

/** A downloaded update that asks to be applied now (extra.urgent in its signed manifest). */
export function usePendingUpdate (): PendingUpdate {
  const { isUpdatePending, downloadedUpdate } = Updates.useUpdates()
  return Updates.isEnabled && isUpdatePending && isUrgentUpdate(downloadedUpdate?.manifest) ? 'restart' : null
}

/**
 * The About page's 检查更新 row: any downloaded update (urgent or not) can be applied there,
 * including one put off with "Later". Null where updates are off (development builds).
 */
export function useUpdateStatus (): UpdateRowStatus | null {
  const { isUpdatePending, isChecking, isDownloading } = Updates.useUpdates()
  const check = manual.useValue()
  if (!Updates.isEnabled)
    return null
  return updateRowStatus({ ready: isUpdatePending, checking: isChecking, downloading: isDownloading, manual: check })
}

/** The person asked from the About page: check now, and download what is found. */
export async function checkForUpdate () {
  if (!Updates.isEnabled || manual.get() === 'checking')
    return
  manual.set('checking')
  try {
    manual.set(await fetchNew() ? null : 'latest')
  } catch (error) {
    diagnostic('app-update', { check: 'failed', manual: true, error: String(error) })
    manual.set('failed')
  }
}

/** Restarts into the downloaded update. */
export function applyUpdate () {
  return Updates.reloadAsync()
}

/** The JavaScript running now: a downloaded update's ID, or the build's own (updateID null). */
export function runningCode (): { updateID: string | null } | null {
  if (!Updates.isEnabled)
    return null
  return { updateID: Updates.isEmbeddedLaunch ? null : Updates.updateId }
}
