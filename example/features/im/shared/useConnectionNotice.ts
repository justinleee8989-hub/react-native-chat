import { useEffect, useRef, useState } from 'react'
import { AccessibilityInfo, Platform } from 'react-native'
import { type ConnectionStatus, offlineStatus, useConnectionStatus } from '../application/connection-status'
import { type MessageKey, useT } from '../i18n'

// How long a step of a normal start or reconnect may take before it is said. Opening the app goes
// through all three in a second or two, over the list it already has: said every time, they read as
// a page that keeps loading. A failure is said at once.
const delays: Partial<Record<ConnectionStatus, number>> = { connecting: 1500, fetching: 3000, syncing: 3000 }
// The app's first connection since it started takes longer (sign-in, the first sync), over the list
// it kept: 连接中 came about 1.6 s in for about 2 s on every cold start. Said only past this; a
// server that cannot be reached is still said after 10 s (`watchUnreachable`).
const firstConnectionDelay = 5000
let everConnected = false
// A failure is said at once while the app was connected. One that comes while a start or reconnect
// is still on its way, before that wait was said, is usually followed by the SDK's next attempt
// connecting within a second: said at once, 未连接 flashed over a list that was about to connect.
const failureWhileConnecting = 3000
// A reconnect goes connecting → connected → syncing. Each step was timed from its own start, and the
// moment of 已连接 between them started the wait again: coming back to the app after ~10 minutes, the
// iPhone took about 5 s to catch up without a word (2026-12-13). Catching up that follows 已连接 this
// soon is timed as part of the same round; a new attempt to connect, or a failure, waits afresh.
const sameRound = 1000
const catchingUp: ReadonlySet<ConnectionStatus> = new Set(['fetching', 'syncing'])
const failures: ReadonlySet<ConnectionStatus> = new Set(['syncFailed', 'offline'])
const keys: Partial<Record<ConnectionStatus, MessageKey>> = {
  connecting: 'status.connecting',
  fetching: 'status.fetching',
  syncing: 'status.syncing',
  syncFailed: 'status.syncFailed',
  offline: 'status.offlineShort',
}

/**
 * Whether the server cannot be reached: it refused, or the SDK has been connecting for so long that
 * the store calls it so (`watchUnreachable`). A page then says 未连接 over what it has.
 */
export function useUnreachable () {
  return useConnectionStatus() === offlineStatus
}

/**
 * Whether the server has not answered: still connecting, or unreachable. A load that fails meanwhile is
 * put down to it. Unreachable alone was not enough: a load failing in the seconds before the store
 * calls the server so (`watchUnreachable`) was said, then taken back a moment later.
 */
export function useAwaitingServer () {
  const status = useConnectionStatus()
  return status === offlineStatus || status === 'connecting'
}

/**
 * The failure a page says (`ProductPage`): not one of a load it made by itself, or of its first load,
 * while the server has not answered (`useAwaitingServer`); that load runs again once it does.
 * `quiet`: the failure is one.
 */
export function useShownError (error: string, quiet: boolean) {
  return useAwaitingServer() && quiet ? '' : error
}

/**
 * What a header says of the connection in place of its own title or subtitle, or nothing while the
 * connection is fine or has been on its way only briefly. Said in the header, not in a bar above the
 * list, so the list does not move when it comes and goes. Once said, it stays until connected.
 *
 * `announce`: the bar it replaces was a live region, and a header does not announce its changes by
 * itself, so the page in front says it to a screen reader; the chat list stays mounted under a chat,
 * and both saying it read it twice. The browser has no announcement: the chat list's header is a
 * live region there instead (`ProductHeader`'s `live`).
 */
export function useConnectionNotice (status: ConnectionStatus | undefined, announce: boolean) {
  const tr = useT()
  const key = status && keys[status]
  const since = useRef(0)
  const startedBy = useRef<ConnectionStatus>(undefined)
  const settledAt = useRef(0)
  const [due, setDue] = useState(false)
  useEffect(() => {
    if (status === 'connected')
      everConnected = true
    if (!key) {
      settledAt.current = since.current ? Date.now() : 0
      setDue(false)
      return
    }
    if (settledAt.current && (Date.now() - settledAt.current >= sameRound || !catchingUp.has(status!))) {
      since.current = 0
      startedBy.current = undefined
    }
    settledAt.current = 0
    if (!since.current) {
      since.current = Date.now()
      startedBy.current = status
    }
    const failure = failures.has(status!)
    const delay = failure
      ? startedBy.current && !failures.has(startedBy.current) ? failureWhileConnecting : 0
      : everConnected ? delays[status!] ?? 0 : Math.max(delays[status!] ?? 0, firstConnectionDelay)
    const left = delay - (Date.now() - since.current)
    if (left <= 0) {
      setDue(true)
      return
    }
    const timer = setTimeout(() => setDue(true), left)
    return () => clearTimeout(timer)
  }, [key, status])
  const notice = key && due ? tr(key) : undefined
  // Said once, when it changes: a page coming back to the front does not say it again.
  const said = useRef<string>(undefined)
  useEffect(() => {
    if (notice === said.current)
      return
    said.current = notice
    if (notice && announce && Platform.OS !== 'web')
      AccessibilityInfo.announceForAccessibility(notice)
  }, [notice, announce])
  return notice
}
