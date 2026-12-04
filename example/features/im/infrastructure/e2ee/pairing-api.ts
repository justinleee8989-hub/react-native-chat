import { encodeBytes } from '../../e2ee/binary.ts'
import type { PairSignal } from '../../e2ee/pairing-signal.ts'
import { requestE2EE, type E2EETransport } from './api-transport.ts'

/** Relays one pairing signal to the account's other devices through the chat server. */
export function sendPairSignal (auth: E2EETransport, signal: PairSignal) {
  return requestE2EE(auth, 'device/pair/signal', {
    deviceID: signal.deviceID, toDeviceID: signal.toDeviceID, sessionID: signal.sessionID,
    kind: signal.kind, payload: encodeBytes(signal.payload.slice().buffer),
  })
}

const inboxInterval = 1500

/**
 * A device not on OpenIM yet (signed in, waiting for another device to approve it) does not get
 * the online notices pairing replies travel by. The chat server keeps the ones addressed to it, as
 * the same notices, and this hands them to `listener` until stopped. A failed poll waits for the
 * next; the pairing screen already says when nothing arrives.
 */
export function pollPairingInbox (auth: E2EETransport, deviceID: string, listener: (notice: unknown) => void) {
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const poll = async () => {
    try {
      const data = await requestE2EE(auth, 'device/pair/inbox', { deviceID })
      const notices: unknown[] = Array.isArray(data?.notices) ? data.notices : []
      for (const notice of notices) {
        if (stopped)
          break
        listener(notice)
      }
    } catch {
      /* The next poll tries again. */
    }
    if (!stopped)
      timer = setTimeout(poll, inboxInterval)
  }
  void poll()
  return () => {
    stopped = true
    if (timer)
      clearTimeout(timer)
  }
}
