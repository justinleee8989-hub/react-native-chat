import { RNE2EEManager, RNKeyProvider } from '@livekit/react-native'
import { RTCKeyDerivationAlgorithm } from '@livekit/react-native-webrtc'
import { createLocalAudioTrack, createLocalVideoTrack, RoomEvent, Track, type LocalTrack, type Room } from 'livekit-client'
import { captureOpenIMSession } from '../../application/store'
import type { CallEncryption } from '../../calls/encryption-types'
import { diagnostic } from '../../shared/diagnostics'
import { ProductError } from '../../shared/product-error'
import { getEncryptionSession } from '../openim/client'
import { pauseCallCapture, resumeCallCapture, stopCallCapture } from './call-capture'

type Context = Parameters<CallEncryption['start']>[1]
type Source = Track.Source.Microphone | Track.Source.Camera

/** Capture stays disabled across publish and key installation. Never disable a
 * frame cryptor as a pause operation: disabling it could pass plaintext frames. */
export function createNativeCallEncryption (): CallEncryption {
  const provider = new RNKeyProvider({ sharedKey: true, keyringSize: 16, ratchetWindowSize: 0,
    discardFrameWhenCryptorNotReady: true, keyDerivationAlgorithm: RTCKeyDerivationAlgorithm.HKDF })
  const manager = new RNE2EEManager(provider)
  let room: Room | undefined
  let context: Context | undefined
  let callKey: ((conversationID: string, callID: string) => Promise<{ version: number, key: Uint8Array }>) | undefined
  let bindingCurrent: (() => boolean) | undefined
  let closed = false
  let ready = false
  let started = false
  let revision = 0
  let failed = false
  let queue: Promise<unknown> = Promise.resolve()
  let closing: Promise<void> | undefined
  let last: number | undefined
  const captures = new Set<LocalTrack>()

  const current = () => !closed && !failed && !!context?.current() && (!bindingCurrent || bindingCurrent())
  function stopCapture () {
    for (const track of captures)
      track.mediaStreamTrack.enabled = false
  }
  function fail (error?: unknown) {
    if (closed || failed)
      return
    // Which step of the frame encryption failed: its messages are fixed texts, without IDs or keys.
    diagnostic('CallEncryption', { failed: error instanceof Error ? error.message.slice(0, 200) : typeof error })
    failed = true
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
  function serial<T> (work: () => Promise<T>) {
    const next = queue.then(work, work)
    queue = next
    return next
  }
  async function remove (track: LocalTrack) {
    track.mediaStreamTrack.enabled = false
    stopCallCapture(track)
    try {
      // A disconnected room has already withdrawn its publications; asking again only logs.
      if (room?.localParticipant.getTrackPublication(track.source)?.track === track)
        await room.localParticipant.unpublishTrack(track)
    } finally {
      captures.delete(track)
    }
  }
  async function pause (retire = false) {
    ready = false
    revision++
    stopCapture()
    await serial(async () => {
      const results = await Promise.allSettled([...captures].map(retire ? remove : pauseCallCapture))
      const error = results.find(result => result.status === 'rejected')
      if (error?.status === 'rejected')
        throw error.reason
    })
  }
  async function setMedia (source: Source, enabled: boolean, stillCurrent: () => boolean) {
    if (!started)
      throw new ProductError('e2ee.callChanging')
    const ticket = revision
    const valid = () => current() && stillCurrent() && ready && ticket === revision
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
        const publication = await room.localParticipant.publishTrack(track, { source })
        await manager.waitForTrackEncryption(publication.trackSid)
        if (!valid())
          return
        track.mediaStreamTrack.enabled = true
      } finally {
        if (!valid() || !track.mediaStreamTrack.enabled)
          await remove(track)
      }
    })
  }
  /** Group keys: the call key comes from the conversation's current key version (design §5).
   * A rekey during the call keeps the key the call started with. */
  async function install (conversationID: string) {
    return serial(async () => {
      if (!callKey || !context || !current())
        throw new ProductError('session.signInFirst')
      const ticket = revision
      const material = await callKey(conversationID, context.roomID)
      const bytes = new Uint8Array(material.key)
      material.key.fill(0)
      try {
        if (conversationID !== context.conversationID || !Number.isSafeInteger(material.version) || material.version < 1 || bytes.length !== 32
          || (last !== undefined && material.version < last))
          throw new ProductError('e2ee.callUnavailable')
        if (!current() || ticket !== revision)
          throw new ProductError('session.signInFirst')
        await manager.setSharedKey(bytes, material.version % 16)
        if (!current() || ticket !== revision)
          throw new ProductError('session.signInFirst')
        last = material.version
        ready = true
      } finally {
        bytes.fill(0)
      }
    })
  }
  return {
    options: { encryption: { e2eeManager: manager } },
    async start (connectedRoom, input) {
      if (context || closed || failed)
        throw new ProductError('e2ee.callUnavailable')
      room = connectedRoom
      context = input
      room.on(RoomEvent.EncryptionError, fail)
      try {
        const owner = await getEncryptionSession({ session: input.session, baseURL: input.baseURL, current: captureOpenIMSession(input.session.userID) })
        if (!current())
          throw new ProductError('session.signInFirst')
        const binding = await owner.session()
        bindingCurrent = binding.current
        if (!current())
          throw new ProductError('session.signInFirst')
        callKey = binding.callKey
        await install(input.conversationID)
        await serial(async () => {
          if (!room || !current())
            throw new ProductError('session.signInFirst')
          await room.setE2EEEnabled(true)
          if (!current())
            throw new ProductError('session.signInFirst')
          started = true
        })
      } catch (error) {
        fail(error)
        throw error
      }
    },
    setMicrophone: (enabled, current) => setMedia(Track.Source.Microphone, enabled, current),
    setCamera: (enabled, current) => setMedia(Track.Source.Camera, enabled, current),
    close () {
      if (closing)
        return closing
      closed = true
      callKey = undefined
      room?.off(RoomEvent.EncryptionError, fail)
      closing = pause(true).finally(() => manager.dispose())
      return closing
    },
  }
}
