import { ProductError } from '../shared/product-error.ts'
import { closeReason, pairingCheckCode, pairingCommitment, parsePairSignal, type PairSignal, type Sha256 } from './pairing-signal.ts'

export interface PairingCode {
  qr: string
  request: ArrayBuffer
  requestID: string
  deviceID: string
  expiresAt: number
}
export interface PairingEnvelope { envelope: ArrayBuffer, keyVersion: number }
export interface PairingOperations {
  begin: () => Promise<PairingCode>
  cancel: (request: ArrayBuffer) => Promise<void>
  finish: (response: PairingEnvelope) => Promise<void>
  resume: () => Promise<boolean>
}
export interface PairingCallbacks {
  subscribe: (listener: (notice: unknown) => void) => () => void
  onCode: (qr: string) => void
  onComplete: () => void
  onError: (error: unknown) => void
}
/** Lets a trusted device approve this one with a tap instead of a scan (see pairing-signal.ts). */
export interface PairingHandshake {
  userID: string
  deviceID: string
  sha256: Sha256
  send: (signal: PairSignal) => Promise<unknown>
  onCheckCode: (code: string) => void
}
const offerInterval = 15000
const revealAttempts = 3
const revealRetryDelay = 2000

/** Owns only the foreground handshake. Account and database lifetimes stay with
 * their platform adapter. Cancelled screens cannot publish late UI results.
 */
export function createPairingLifecycle (options: PairingCallbacks & {
  create: (current: () => boolean) => PairingOperations
  current: () => boolean
  parse: (notice: unknown, requestID: string) => PairingEnvelope | undefined
  invalidateOnFinishError?: boolean
  handshake?: PairingHandshake
}) {
  let disposed = false
  let busy = true
  let pending: PairingCode | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let offers: ReturnType<typeof setInterval> | undefined
  let partner: string | undefined
  // What the offers committed to, once sent: a withdraw repeats it so trusted devices can match it.
  let offered: { code: PairingCode, commitment: Uint8Array } | undefined
  const handshake = options.handshake
  const current = () => !disposed && options.current()
  const operations = options.create(current)
  const report = (error: unknown) => {
    if (current())
      options.onError(error)
  }
  const unsubscribe = options.subscribe(notice => {
    if (busy || !pending || !current())
      return
    if (handshake) {
      const signal = parsePairSignal(notice, handshake.userID, handshake.deviceID)
      if (signal) {
        if (signal.kind === 'nonce' && signal.sessionID === pending.requestID && !partner)
          answer(pending, signal)
        // The device that answered voided this request: its code is dead, a new one is needed.
        else if (signal.kind === 'close' && signal.sessionID === pending.requestID && signal.deviceID === partner)
          closed(closeReason(signal.payload))
        return
      }
    }
    const response = options.parse(notice, pending.requestID)
    if (!response)
      return
    busy = true
    void operations.finish(response).then(() => {
      if (current())
        options.onComplete()
      dispose()
    }).catch(error => {
      if (!current()) {
        dispose()
        return
      }
      busy = false
      report(error)
      if (options.invalidateOnFinishError) {
        if (current())
          options.onCode('')
        dispose()
      }
    })
  })
  async function start () {
    if (await operations.resume()) {
      if (current())
        options.onComplete()
      dispose()
      return
    }
    if (!current()) {
      dispose()
      return
    }
    pending = await operations.begin()
    if (!current()) {
      const request = pending.request
      pending = undefined
      await operations.cancel(request)
      dispose()
      return
    }
    busy = false
    timer = setTimeout(() => {
      report(new ProductError('e2ee.pairExpired'))
      if (current())
        options.onCode('')
      dispose()
    }, Math.max(0, pending.expiresAt - Date.now()))
    options.onCode(pending.qr)
    if (handshake)
      void offer(pending).catch(() => {})
  }
  // The offer is unreliable and old devices may come online later, so it repeats until a
  // trusted device answers. Failures leave the QR code as the way to pair.
  async function offer (code: PairingCode) {
    if (!handshake)
      return
    const commitment = await pairingCommitment(code.qr, handshake.sha256)
    const send = () => {
      if (current() && !partner && pending === code)
        void handshake.send({ deviceID: handshake.deviceID, toDeviceID: '', sessionID: code.requestID, kind: 'offer', payload: commitment }).catch(() => {})
    }
    if (!current())
      return
    offered = { code, commitment }
    send()
    if (offers)
      clearInterval(offers)
    offers = setInterval(send, offerInterval)
  }
  function answer (code: PairingCode, signal: PairSignal) {
    if (!handshake)
      return
    partner = signal.deviceID
    if (offers)
      clearInterval(offers)
    const reveal = { deviceID: handshake.deviceID, toDeviceID: partner, sessionID: code.requestID, kind: 'reveal' as const, payload: new TextEncoder().encode(code.qr) }
    // The code is shown at once: it only matters if the other device shows the same one. A slow
    // relay can deliver a reveal whose request timed out here, so it is sent again before giving up.
    void pairingCheckCode(code.qr, signal.payload, handshake.sha256)
      .then(async checkCode => {
        if (current() && pending === code)
          handshake.onCheckCode(checkCode)
        for (let attempt = 1; ; attempt++) {
          try {
            return await handshake.send(reveal)
          } catch (error) {
            if (attempt >= revealAttempts || !current() || pending !== code)
              throw error
          }
          await new Promise(resolve => setTimeout(resolve, revealRetryDelay))
        }
      })
      .catch(error => {
        if (pending !== code)
          return
        // Let another trusted device (or a retry) answer a fresh offer.
        partner = undefined
        if (current())
          handshake.onCheckCode('')
        report(error)
        void offer(code).catch(() => {})
      })
  }
  function closed (reason: 'refused' | 'declined') {
    report(new ProductError(reason === 'declined' ? 'e2ee.pairClosedDeclined' : 'e2ee.pairClosedRefused'))
    if (current()) {
      handshake?.onCheckCode('')
      options.onCode('')
    }
    dispose()
  }
  function dispose () {
    if (disposed)
      return
    disposed = true
    unsubscribe()
    if (timer)
      clearTimeout(timer)
    if (offers)
      clearInterval(offers)
    if (pending)
      void operations.cancel(pending.request).catch(() => {})
    withdraw()
  }
  // Best effort, as the app may be on its way to the background: a trusted device still showing
  // this request (its offer, or the field for its code) closes it rather than wait on a dead one.
  // Sent once let in too: the account's other devices still show the offer otherwise.
  function withdraw () {
    const sent = offered
    offered = undefined
    if (!handshake || !sent)
      return
    void handshake.send({ deviceID: handshake.deviceID, toDeviceID: '', sessionID: sent.code.requestID, kind: 'withdraw', payload: sent.commitment.slice() })
      .catch(() => {})
  }
  void start().catch(error => {
    report(error)
    dispose()
  })
  return { dispose }
}
