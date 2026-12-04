import { closePayload, type PairCloseReason, pairingCheckCode, parsePairSignal, sameCommitment, type PairSignal, type Sha256 } from './pairing-signal.ts'
import { parsePairingQR } from './pairing-wire.ts'

/**
 * A trusted device's side of tap-to-approve pairing (see pairing-signal.ts). It surfaces one
 * request at a time: a new device's offer, then, after the user taps Check, a field for the check
 * code the new device shows. Only the code typed here unlocks approval, so approving cannot be
 * done without looking at the new device; the code itself never leaves this object. Approval
 * itself stays with the platform's existing pairing code.
 */
export type PairingRequestState =
  | { step: 'idle' }
  | { step: 'offered', deviceID: string }
  | { step: 'waiting', deviceID: string }
  | { step: 'enter', deviceID: string, wrong: number }
  | { step: 'invalid' }
  /** Too many wrong codes: the request is void. */
  | { step: 'refused' }
  /** The user said the new device is not theirs. */
  | { step: 'declined' }

/** Steps that end a request with something to say; the next offer may replace them. */
export type ClosedPairingStep = 'invalid' | 'refused' | 'declined'
export const isClosedPairingRequest = (state: PairingRequestState): state is Extract<PairingRequestState, { step: ClosedPairingStep }> =>
  state.step === 'invalid' || state.step === 'refused' || state.step === 'declined'

const offerLifetime = 5 * 60 * 1000
const revealTimeout = 60 * 1000
export const pairingCodeAttempts = 3

/** The digits of a typed code: spaces and the like are dropped, as on the new device's screen. */
export const codeDigits = (code: string) => code.replace(/\D/g, '')

export function createPairingApprover (options: {
  userID: string
  deviceID: string
  server: string
  sha256: Sha256
  random: (length: number) => Uint8Array
  send: (signal: PairSignal) => Promise<unknown>
  subscribe: (listener: (notice: unknown) => void) => () => void
  onChange: (state: PairingRequestState) => void
}) {
  let disposed = false
  let state: PairingRequestState = { step: 'idle' }
  let offer: { deviceID: string, sessionID: string, commitment: Uint8Array, expires: number } | undefined
  let nonce: Uint8Array | undefined
  let expected: { checkCode: string, qr: string } | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const ignored = new Set<string>()
  const set = (next: PairingRequestState) => {
    state = next
    if (!disposed)
      options.onChange(next)
  }
  const clear = () => {
    if (timer)
      clearTimeout(timer)
    timer = undefined
    nonce?.fill(0)
    nonce = undefined
    expected = undefined
    offer = undefined
  }
  // Best effort: the new device learns its request is void instead of showing a dead code.
  const close = (current: NonNullable<typeof offer>, reason: PairCloseReason) => {
    void options.send({ deviceID: options.deviceID, toDeviceID: current.deviceID, sessionID: current.sessionID, kind: 'close', payload: closePayload(reason) })
      .catch(() => {})
  }
  const expireAfter = (ms: number, next: PairingRequestState) => {
    if (timer)
      clearTimeout(timer)
    timer = setTimeout(() => {
      clear()
      set(next)
    }, ms)
  }
  const unsubscribe = options.subscribe(notice => {
    const signal = parsePairSignal(notice, options.userID, options.deviceID)
    if (!signal || disposed)
      return
    if (signal.kind === 'offer') {
      // One request at a time; repeats of the shown one are expected while it waits. A new request
      // from the device already shown means it refreshed: the shown one is gone there.
      const replaces = !!offer && signal.deviceID === offer.deviceID && signal.sessionID !== offer.sessionID
      if (ignored.has(signal.sessionID) || (!replaces && state.step !== 'idle' && !isClosedPairingRequest(state)))
        return
      if (replaces && offer) {
        ignored.add(offer.sessionID)
        clear()
      }
      offer = { deviceID: signal.deviceID, sessionID: signal.sessionID, commitment: signal.payload, expires: Date.now() + offerLifetime }
      expireAfter(offerLifetime, { step: 'idle' })
      set({ step: 'offered', deviceID: signal.deviceID })
      return
    }
    if (signal.kind === 'reveal' && state.step === 'waiting' && offer && nonce
      && signal.deviceID === offer.deviceID && signal.sessionID === offer.sessionID)
      void reveal(new TextDecoder().decode(signal.payload), offer, nonce)
  })
  async function reveal (qr: string, current: NonNullable<typeof offer>, sent: Uint8Array) {
    try {
      const target = parsePairingQR(qr, options.userID, options.server)
      if (!await sameCommitment(qr, current.commitment, options.sha256)
        || target.deviceID !== current.deviceID || target.requestID !== current.sessionID)
        throw new Error('Pairing request does not match its offer')
      const checkCode = await pairingCheckCode(qr, sent, options.sha256)
      if (offer !== current)
        return
      expireAfter(Math.max(0, target.expiresAt - Date.now()), { step: 'idle' })
      expected = { checkCode: codeDigits(checkCode), qr }
      set({ step: 'enter', deviceID: current.deviceID, wrong: 0 })
    } catch {
      if (offer !== current)
        return
      ignored.add(current.sessionID)
      clear()
      set({ step: 'invalid' })
    }
  }
  return {
    /** The user tapped Check: answer the offer and wait for the new device's request. */
    async check () {
      if (state.step !== 'offered' || !offer || offer.expires <= Date.now())
        return
      const current = offer
      nonce = options.random(32)
      set({ step: 'waiting', deviceID: current.deviceID })
      expireAfter(revealTimeout, { step: 'invalid' })
      try {
        await options.send({ deviceID: options.deviceID, toDeviceID: current.deviceID, sessionID: current.sessionID, kind: 'nonce', payload: nonce.slice() })
      } catch (error) {
        if (offer === current) {
          clear()
          set({ step: 'idle' })
        }
        throw error
      }
    },
    /**
     * The code the user typed. It hands back the request to approve when it is the new device's
     * code; otherwise it counts a miss, and the last allowed miss voids the request. A code not
     * typed in full is no attempt: an early tap must not use one up.
     */
    enter (code: string): string | undefined {
      if (state.step !== 'enter' || !expected || !offer || codeDigits(code).length !== expected.checkCode.length)
        return undefined
      if (codeDigits(code) === expected.checkCode)
        return expected.qr
      const wrong = state.wrong + 1
      if (wrong < pairingCodeAttempts) {
        set({ ...state, wrong })
        return undefined
      }
      ignored.add(offer.sessionID)
      close(offer, 'refused')
      clear()
      set({ step: 'refused' })
      return undefined
    },
    /** Not the user's device: this request is not shown again. */
    decline () {
      if (offer) {
        ignored.add(offer.sessionID)
        // Only a request this device answered has a code on the new device to take back.
        if (state.step === 'enter' || state.step === 'waiting')
          close(offer, 'declined')
      }
      clear()
      set({ step: 'declined' })
    },
    /** Ignore, close, or done: this request is not shown again. */
    dismiss () {
      if (offer)
        ignored.add(offer.sessionID)
      clear()
      set({ step: 'idle' })
    },
    dispose () {
      disposed = true
      unsubscribe()
      clear()
    },
  }
}
