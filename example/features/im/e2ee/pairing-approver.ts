import { pairingCheckCode, parsePairSignal, sameCommitment, type PairSignal, type Sha256 } from './pairing-signal.ts'
import { parsePairingQR } from './pairing-wire.ts'

/**
 * A trusted device's side of tap-to-approve pairing (see pairing-signal.ts). It surfaces one
 * request at a time: a new device's offer, then, after the user taps Check, the check code to
 * compare. Approval itself stays with the platform's existing pairing code.
 */
export type PairingRequestState =
  | { step: 'idle' }
  | { step: 'offered', deviceID: string }
  | { step: 'waiting', deviceID: string }
  | { step: 'compare', deviceID: string, checkCode: string, qr: string }
  | { step: 'invalid' }

const offerLifetime = 5 * 60 * 1000
const revealTimeout = 60 * 1000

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
    offer = undefined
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
      // One request at a time; repeats of the shown one are expected while it waits.
      if (ignored.has(signal.sessionID) || (state.step !== 'idle' && state.step !== 'invalid'))
        return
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
      set({ step: 'compare', deviceID: current.deviceID, checkCode, qr })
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
    /** Ignore, decline, or done: this request is not shown again. */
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
