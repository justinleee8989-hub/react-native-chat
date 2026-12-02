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
