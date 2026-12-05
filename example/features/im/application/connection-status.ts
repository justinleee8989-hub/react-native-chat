import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { isProductError, ProductError } from '../shared/product-error.ts'

/** Where the connection to the IM server stands; the chat list and a chat say it in their header (`useConnectionNotice`). */
export type ConnectionStatus = 'signedOut' | 'connecting' | 'fetching' | 'syncing' | 'connected' | 'syncFailed' | 'offline'

/**
 * The IM server cannot be reached, whatever the cause: the app keeps the user in and connects again
 * by itself, so there is nothing else for them to do or read.
 */
export const offlineStatus: ConnectionStatus = 'offline'

type Source = { subscribe: (listener: () => void) => () => void, status: () => ConnectionStatus }
let source: Source | undefined
const unsubscribed = () => () => {}
const unknown = (): ConnectionStatus => 'signedOut'

/** The store registers its runtime here, so screens can read the status without importing it. */
export function provideConnectionStatus (next: Source) {
  source = next
}

/** The connection status alone: a component reading only it is not re-rendered by every update. */
export function useConnectionStatus () {
  return useSyncExternalStore(source?.subscribe ?? unsubscribed, source?.status ?? unknown, source?.status ?? unknown)
}

/** Whether the server can be reached: connected, or catching up with it. */
export function isReachable (status: ConnectionStatus) {
  return status !== offlineStatus && status !== 'connecting' && status !== 'signedOut'
}

/**
 * What `failed` while the server could not be reached is tried again (`retry`) once it can: nothing
 * else would try it until the app next came back to the foreground.
 */
export function useRetryWhenReachable (failed: boolean, retry: () => void) {
  const reachable = isReachable(useConnectionStatus())
  const latest = useRef({ failed, retry })
  useLayoutEffect(() => {
    latest.current = { failed, retry }
  })
  useEffect(() => {
    if (reachable && latest.current.failed)
      latest.current.retry()
  }, [reachable])
}

/** The connection status now, outside React: what a failure is put down to when it happens (`useTask`). */
export function connectionStatus () {
  return source?.status() ?? unknown()
}

/**
 * Offline nearly every request fails, mostly with a generic SDK error (操作失败): it is said as the
 * want of the server. A failure the app words itself is not the connection's, and is said as it is.
 */
export function offlineWorded (error: unknown, status: ConnectionStatus) {
  return status === offlineStatus && !isProductError(error) ? new ProductError('status.offline') : error
}
