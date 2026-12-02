import { BaseKeyProvider, createLocalAudioTrack, createLocalVideoTrack, isE2EESupported, RoomEvent, Track, type LocalTrack, type Room } from 'livekit-client'
import { captureOpenIMSession } from '../../../application/store'
import type { CallEncryption } from '../../../calls/encryption-types'
import { ProductError } from '../../../shared/product-error'
import { getWebEncryptionSession } from '../../openim/client.web'
import { pauseCallCapture, resumeCallCapture, stopCallCapture } from '../call-capture'
import { callKeyProof, missingRemoteKey, observeCallWorker } from './call-worker'

/** A call's media key, exported from the conversation's group key. */
interface WebCallKey { epoch: number, key: Uint8Array<ArrayBuffer> }
type Context = Parameters<CallEncryption['start']>[1]
/** How long a remote frame may name a key slot this side has not installed. The native
 * frame cryptor patch (RNE2EEManager) holds an undecryptable remote track to the same limit. */
export const MISSING_KEY_GRACE_MS = 20_000
type Source = Track.Source.Microphone | Track.Source.Camera
class MlsKeyProvider extends BaseKeyProvider {
  private active = true
  constructor () {
    super({ sharedKey: true, keyringSize: 16, ratchetWindowSize: 0, failureTolerance: -1, keySize: 128 })
  }
  async install (bytes: Uint8Array<ArrayBuffer>, index: number, current: () => boolean) {
    const key = await crypto.subtle.importKey('raw', bytes, 'HKDF', false, ['deriveBits', 'deriveKey'])
    const proof = await callKeyProof(key)
    if (!this.active || !current())
      throw new ProductError('e2ee.callChanging')
    this.onSetEncryptionKey(key, undefined, index)
    return proof
  }
  async close () {
    this.active = false
    // CryptoKey cannot be zeroized. Replace retained key references after the
    // media worker is terminated; the browser releases those opaque handles.
    const empty = new Uint8Array(32)
    const key = await crypto.subtle.importKey('raw', empty, 'HKDF', false, ['deriveBits', 'deriveKey'])
    for (const info of this.getKeys())
      info.key = key
    this.removeAllListeners()
  }
}
function unavailable (): CallEncryption {
  const reject = async () => {
    throw new ProductError('e2ee.callUnavailable')
  }
  return { options: {}, start: reject, setMicrophone: reject, setCamera: reject, close: async () => {} }
}
/** Capture remains disabled until the fixed local worker confirms the exact
 * installed call key and the sender transform. Key version changes stop capture first.
 */
export function createWebCallEncryption (): CallEncryption {
  if (typeof window === 'undefined' || !globalThis.isSecureContext || !isE2EESupported())
    return unavailable()
  const provider = new MlsKeyProvider()
  const worker = new Worker('/xim-e2ee/v9/livekit-worker.js', { type: 'module', name: 'xim-call-e2ee' })
  // Undecryptable frames are dropped meanwhile; the slot must be installed in time.
  const missingKeys = new Map<number, ReturnType<typeof setTimeout>>()
  let installedIndex: number | undefined
  const observer = observeCallWorker(worker, fail, missing)
  let room: Room | undefined
  let context: Context | undefined
  let exportKey: ((conversationID: string, call: string) => Promise<WebCallKey>) | undefined
  let unsubscribeOwner: (() => void) | undefined
  let bindingCurrent: (() => boolean) | undefined
  let closed = false
  let failed = false
  let ready = false
  let started = false

  let revision = 0
  let last: { epoch: number } | undefined
  let queue: Promise<unknown> = Promise.resolve()
  let closing: Promise<void> | undefined
  const captures = new Set<LocalTrack>()
  const current = () => !closed && !failed && !!context?.current() && (!bindingCurrent || bindingCurrent())
  const stopCapture = () => {
    for (const track of captures)
      track.mediaStreamTrack.enabled = false
  }
  function clearMissing () {
    for (const timer of missingKeys.values())
      clearTimeout(timer)
    missingKeys.clear()
  }
  function missing (index: number) {
    if (failed || closed || index === installedIndex || missingKeys.has(index))
      return
    missingKeys.set(index, setTimeout(fail, MISSING_KEY_GRACE_MS))
  }
  function encryptionError (error: unknown) {
    const index = missingRemoteKey(error)
    if (index === undefined)
      fail()
    else
      missing(index)
  }
  function fail () {
    if (failed || closed)
      return
    failed = true
    clearMissing()
    ready = false
    revision++
    stopCapture()
    for (const track of captures)
      stopCallCapture(track)
    try {
      context?.failed()
    } finally {
      void room?.disconnect().catch(() => {})
    }
  }
  const serial = <T>(work: () => Promise<T>) => {
    const next = queue.then(work, work)
    queue = next
    return next
  }
  const remove = async (track: LocalTrack) => {
    track.mediaStreamTrack.enabled = false
    stopCallCapture(track)
    observer.forgetFrame(track.mediaStreamID)
    try {
      // A disconnected room has already withdrawn its publications; asking again only logs.
      if (room?.localParticipant.getTrackPublication(track.source)?.track === track)
        await room.localParticipant.unpublishTrack(track)
    } finally {
      captures.delete(track)
    }
  }
  const pause = async (retire = false) => {
    ready = false
    revision++
    stopCapture()
    await serial(async () => {
      const results = await Promise.allSettled([...captures].map(retire ? remove : pauseCallCapture))
      const failure = results.find(item => item.status === 'rejected')
      if (failure?.status === 'rejected')
        throw failure.reason
    })
  }
  const setMedia = async (source: Source, enabled: boolean, stillCurrent: () => boolean) => {
    if (!started)
      throw new ProductError('e2ee.callChanging')
    const ticket = revision
    const valid = () => current() && stillCurrent() && ready && revision === ticket
    return serial(async () => {
      if (!room || !valid())
        throw new ProductError('e2ee.callChanging')
      const existing = room.localParticipant.getTrackPublication(source)?.track
      if (!enabled) {
        if (existing)
          await remove(existing)
        return
      }
      if (existing && captures.has(existing)) {
        if (existing.mediaStreamTrack.enabled)
          return
        try {
          await resumeCallCapture(existing, valid)
        } finally {
          if (!valid() || !existing.mediaStreamTrack.enabled)
            await remove(existing)
        }
        return
      }
      const track = source === Track.Source.Microphone ? await createLocalAudioTrack() : await createLocalVideoTrack()
      track.mediaStreamTrack.enabled = false
      captures.add(track)
      try {
        if (!valid())
          return
        await room.localParticipant.publishTrack(track, { source })
        await observer.frame(track.mediaStreamID)
        await observer.enabled()
        if (!valid())
          return
        track.mediaStreamTrack.enabled = true
      } finally {
        if (!valid() || !track.mediaStreamTrack.enabled)
          await remove(track)
      }
    })
  }
  const install = (conversationID: string) => serial(async () => {
    if (!context || !exportKey || !current())
      throw new ProductError('e2ee.callUnavailable')
    const ticket = revision
    const material = await exportKey(conversationID, context.roomID)
    try {
      if (conversationID !== context.conversationID || material.key.byteLength !== 32
        || !Number.isSafeInteger(material.epoch) || material.epoch < 1
        || (last && material.epoch < last.epoch))
        throw new ProductError('e2ee.callUnavailable')
      const valid = () => current() && ticket === revision
      const index = material.epoch % 16
      const proof = await provider.install(material.key, index, valid)
      await observer.key(index, proof)
      if (!valid())
        throw new ProductError('e2ee.callChanging')
      last = { epoch: material.epoch }
      installedIndex = index
      clearTimeout(missingKeys.get(index))
      missingKeys.delete(index)
      ready = true
    } finally {
      material.key.fill(0)
    }
  })
  return {
    options: { encryption: { keyProvider: provider, worker } },
    async start (target, input) {
      if (context || closed || failed)
        throw new ProductError('e2ee.callUnavailable')
      room = target
      context = input
      room.on(RoomEvent.EncryptionError, encryptionError)
      try {
        const auth = { session: input.session, baseURL: input.baseURL, current }
        const owner = await getWebEncryptionSession({ ...auth, current: captureOpenIMSession(input.session.userID) })
        if (!current())
          throw new ProductError('session.signInFirst')
        const binding = await owner.session()
        if (!current())
          throw new ProductError('session.signInFirst')
        bindingCurrent = binding.current
        if (!current())
          throw new ProductError('session.signInFirst')
        unsubscribeOwner = owner.onInvalidated(fail)
        // Group keys: the call key comes from the conversation's current key version (design §5).
        // A rekey during the call keeps the key the call started with.
        exportKey = async (conversationID: string, callID: string) => {
          const { version, key } = await binding.callKey(conversationID, callID)
          return { epoch: version, key: new Uint8Array(key) }
        }
        if (!current())
          throw new ProductError('session.signInFirst')
        await install(input.conversationID)
        await serial(async () => {
          if (!room || !current())
            throw new ProductError('session.signInFirst')
          await room.setE2EEEnabled(true)
          await observer.enabled()
          if (!current())
            throw new ProductError('session.signInFirst')
          started = true
        })
      } catch (error) {
        fail(); throw error
      }
    },
    setMicrophone: (enabled, current) => setMedia(Track.Source.Microphone, enabled, current),
    setCamera: (enabled, current) => setMedia(Track.Source.Camera, enabled, current),
    close () {
      if (closing)
        return closing
      closed = true
      unsubscribeOwner?.()
      room?.off(RoomEvent.EncryptionError, encryptionError)
      clearMissing()
      observer.close()
      worker.terminate()
      closing = pause(true).finally(async () => {
        exportKey = undefined; context = undefined; room = undefined; await provider.close()
      })
      return closing
    },
  }
}
