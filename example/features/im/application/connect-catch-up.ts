/**
 * OpenIM merges online-status changes about once a second and pushes only to users it already counts
 * as online. A message sent in that window after a (re)connect, once the SDK has finished its own
 * catch-up, is neither pushed nor pulled until the next push or reconnect. Some seconds after each
 * connect, ask the SDK to pull once more. A newer connect or a lost connection replaces the pending one.
 * The SDK ignores such a request for about five seconds after it connects (measured on the Web).
 */
export function createConnectCatchUp (pull: () => void, delayMs = 6000) {
  let timer: ReturnType<typeof setTimeout> | undefined
  const cancel = () => {
    clearTimeout(timer)
    timer = undefined
  }
  return {
    connected: () => {
      cancel()
      timer = setTimeout(() => {
        timer = undefined
        pull()
      }, delayMs)
    },
    cancel,
  }
}

/** After a failed sync, the waits before asking the SDK to pull again. */
export const SYNC_RETRY_DELAYS = [5000, 15000, 30000, 60000]

/**
 * The SDK says a sync failed and leaves it there until the next reconnect, which a connection that
 * stays up never brings. A pull that failed half way leaves conversations with no message here,
 * and the SDK's list leaves out a conversation with none: on a poor network a phone signed in
 * without 收藏夹 and its pinned groups, which came back only when someone wrote in them. Ask again
 * a few times as time passes, until a sync finishes or the connection is lost (its reconnect syncs).
 */
export function createSyncRetry (pull: () => void, delays = SYNC_RETRY_DELAYS) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let attempt = 0
  const reset = () => {
    clearTimeout(timer)
    timer = undefined
    attempt = 0
  }
  return {
    failed: () => {
      if (timer || attempt >= delays.length)
        return
      timer = setTimeout(() => {
        timer = undefined
        pull()
      }, delays[attempt++])
    },
    finished: reset,
    cancel: reset,
  }
}
