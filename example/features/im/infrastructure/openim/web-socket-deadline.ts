// The native SDK gives up on a handshake after 45 seconds and dials again.
export const HANDSHAKE_TIMEOUT = 45000

/**
 * The Web SDK dials its WebSocket without a deadline, so a server that takes the connection and
 * never answers keeps it connecting for good. Close such a socket like the native SDK does: the SDK
 * sees a failed dial and retries on its own schedule.
 */
export function limitHandshake (scope: { WebSocket?: typeof WebSocket }, isServer: (url: string) => boolean, milliseconds = HANDSHAKE_TIMEOUT) {
  const Native = scope.WebSocket
  if (!Native)
    return
  const connecting = Native.CONNECTING
  scope.WebSocket = class extends Native {
    constructor (url: string | URL, protocols?: string | string[]) {
      super(url, protocols)
      if (!isServer(String(url)))
        return
      const timer = setTimeout(() => {
        if (this.readyState === connecting)
          this.close()
      }, milliseconds)
      const settle = () => clearTimeout(timer)
      this.addEventListener('open', settle)
      this.addEventListener('close', settle)
    }
  }
}
