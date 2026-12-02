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
