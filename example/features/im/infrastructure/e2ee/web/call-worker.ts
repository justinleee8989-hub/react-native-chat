import { encodeHex } from '../../../e2ee/binary.ts'
type Pending = { resolve: () => void, reject: (error: Error) => void, timer: ReturnType<typeof setTimeout> }
const fingerprint = (bytes: Uint8Array) => encodeHex(bytes)
export async function callKeyProof (key: CryptoKey) {
  const proof = new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: new TextEncoder().encode('xim/livekit/key-ready/v1') }, key, 256))
  try {
    return fingerprint(proof)
  } finally {
    proof.fill(0)
  }
}
/** A receiver can see a member's next-epoch frames before its own group change
 * lands. Only that case, a remote frame naming a keyring slot this side has not
 * installed yet, is transient; every other cryptor error still ends the call. */
export function missingRemoteKey (error: unknown) {
  const match = error instanceof Error ? /^MissingKey: missing key at index (\d{1,3}) for participant /.exec(error.message) : null
  const index = match ? Number(match[1]) : -1
  return index >= 0 && index <= 15 ? index : undefined
}
/** Acknowledgements are added to a hash-pinned local LiveKit worker artifact.
 * No request, origin or key is accepted from a remote signalling message. */
export function observeCallWorker (worker: Worker, failed: () => void, missing: (index: number) => void) {
  let active = true
  let enabled = false
  const frames = new Set<string>()
  const keys = new Set<string>()
  const waiting = new Map<string, Pending>()
  const failure = () => new Error('Encrypted media worker is unavailable')
  const settle = (id: string) => {
    const item = waiting.get(id)
    if (item) {
      clearTimeout(item.timer); waiting.delete(id); item.resolve()
    }
  }
  const close = () => {
    active = false
    worker.removeEventListener('message', message)
    worker.removeEventListener('error', broken)
    worker.removeEventListener('messageerror', broken)
    for (const item of waiting.values()) {
      clearTimeout(item.timer); item.reject(failure())
    }
    waiting.clear(); frames.clear(); keys.clear()
  }
  const broken = () => {
    if (active) {
      close(); failed()
    }
  }
  const message = (event: MessageEvent) => {
    const value = event.data
    if (!active || !value)
      return
    if (value.kind === 'ximKeyInstalled') {
      const proof = value.data?.proof
      if (!(proof instanceof ArrayBuffer) || proof.byteLength !== 32 || !Number.isInteger(value.data?.index) || value.data.index < 0 || value.data.index > 15) {
        broken()
        return
      }
      const bytes = new Uint8Array(proof)
      const id = `key:${value.data.index}:${fingerprint(bytes)}`
      bytes.fill(0)
      if (keys.size >= 32)
        keys.delete(keys.values().next().value!)
      keys.add(id)
      settle(id)
    } else if (value.kind === 'ximFrameReady') {
      if (typeof value.data?.trackId !== 'string' || !value.data.trackId || value.data.trackId.length > 256) {
        broken()
        return
      }
      frames.add(value.data.trackId)
      settle('frame:' + value.data.trackId)
    } else if (value.kind === 'enable' && value.data?.local) {
      if (value.data.enabled !== true) {
        broken()
        return
      }
      enabled = true
      settle('enabled')
    } else if (value.kind === 'error') {
      const index = missingRemoteKey(value.data?.error)
      if (index === undefined)
        broken()
      else
        missing(index)
    }
  }
  const wait = (id: string, ready: boolean) => {
    if (!active)
      return Promise.reject(failure())
    if (ready)
      return Promise.resolve()
    if (waiting.has(id) || waiting.size >= 4)
      return Promise.reject(failure())
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        waiting.delete(id); reject(failure()); broken()
      }, 15000)
      waiting.set(id, { resolve, reject, timer })
    })
  }
  worker.addEventListener('message', message)
  worker.addEventListener('error', broken)
  worker.addEventListener('messageerror', broken)
  return {
    close,
    key: (index: number, proof: string) => wait(`key:${index}:${proof}`, keys.has(`key:${index}:${proof}`)),
    enabled: () => wait('enabled', enabled),
    frame: (id: string) => wait('frame:' + id, frames.has(id)),
    forgetFrame: (id: string) => frames.delete(id),
  }
}
