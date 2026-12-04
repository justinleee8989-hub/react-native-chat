import { encodeBytes } from '../../e2ee/binary.ts'
import type { PairRequester } from '../../e2ee/pairing-approver.ts'
import type { PairSignal } from '../../e2ee/pairing-signal.ts'
import type { DeviceDescription } from '../../shared/device-description.ts'
import { requestE2EE, type E2EETransport } from './api-transport.ts'

/**
 * Relays one pairing signal to the account's other devices through the chat server. An offer may
 * carry what the device says it is; the server files it with the address it came from.
 */
export function sendPairSignal (auth: E2EETransport, signal: PairSignal, device?: DeviceDescription) {
  return requestE2EE(auth, 'device/pair/signal', {
    deviceID: signal.deviceID, toDeviceID: signal.toDeviceID, sessionID: signal.sessionID,
    kind: signal.kind, payload: encodeBytes(signal.payload.slice().buffer),
    ...(signal.kind === 'offer' && device ? { device } : {}),
  })
}

/** Who sent an offer, as the server filed it. The model is what that device claims; the rest is the server's. */
export interface PairOfferDetails extends PairRequester {
  deviceID: string
}

const text = (value: unknown) => typeof value === 'string' ? value : ''

/**
 * Who sent the offer of `sessionID`, if the server filed it for `deviceID` (the device that sent the
 * offer); undefined when it kept nothing, kept it for another device, or cannot be reached.
 */
export async function pairOfferDetails (auth: E2EETransport, sessionID: string, deviceID: string): Promise<PairOfferDetails | undefined> {
  try {
    const offer = (await requestE2EE(auth, 'device/pair/offer', { sessionID }))?.offer
    if (offer?.deviceID !== deviceID)
      return undefined
    return { deviceID, model: text(offer.model), os: text(offer.os), ip: text(offer.ip), location: text(offer.location) }
  } catch {
    return undefined
  }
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
