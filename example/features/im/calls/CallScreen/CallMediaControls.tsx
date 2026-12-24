import React, { useEffect, useEffectEvent, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { Room } from 'livekit-client'
import { calls } from '../../application/store'
import { useT } from '../../i18n'
import type { useTask } from '../../shared/useTask'
import { CallControl, CallMediaRow } from '../CallPresentation'
import type { CallEncryption } from '../encryption-types'
import { callError } from '../errors'
import { stopLocalCapture } from '../media-setup'
import { setCallSpeaker } from '../platform'
import type { MediaPreferences } from '../server-controller'
import { systemMicrophone } from '../system-microphone'
import type { CallRoomSnapshot } from './room-snapshot'

type Source = 'microphone' | 'camera'
interface Props {
  room: Room
  encryption: CallEncryption
  task: ReturnType<typeof useTask>
  mediaActive: RefObject<boolean>
  active?: { media: MediaPreferences }
  roomID: string
  managed: boolean
  snapshot: CallRoomSnapshot
  setRevision: Dispatch<SetStateAction<number>>
  hangUp: () => void
  dropped: boolean
  /** The media the call set out with has been applied here (its permissions answered). */
  mediaSet: boolean
}
export function CallMediaControls ({ room, encryption, task, mediaActive, active, roomID, managed, snapshot, setRevision, hangUp, dropped, mediaSet }: Props) {
  const tr = useT()
  const disabled = task.busy || snapshot.state !== 'connected'
  // Until the media the call set out with is applied here, the buttons show it, as the ringing page
  // did: the room publishes the microphone a moment after it connects, and they read 已静音 meanwhile.
  const applied = mediaSet && snapshot.state === 'connected'
  const microphone = applied ? snapshot.microphone : active?.media.microphone !== false
  const camera = applied ? snapshot.camera : !!active?.media.camera
  // An encrypted call publishes capture only once its key and sender are confirmed.
  const setCapture = (source: Source, enabled: boolean, current: () => boolean) =>
    source === 'microphone' ? encryption.setMicrophone(enabled, current) : encryption.setCamera(enabled, current)
  // `choose` picks the state from the current one. `tellSystem`: the microphone's state is said to
  // the system's call banner (iOS), except when it was switched there, or it would echo back.
  const switchMedia = (source: Source, choose: (now: boolean) => boolean, tellSystem: boolean) => {
    void task.run(async current => {
      const still = () => current() && mediaActive.current
      try {
        const now = source === 'microphone' ? room.localParticipant.isMicrophoneEnabled : room.localParticipant.isCameraEnabled
        const next = choose(now)
        if (next === now)
          return
        await setCapture(source, next, still)
        if (still()) {
          calls.setMediaPreference(roomID, source, next)
          if (source === 'microphone' && tellSystem)
            systemMicrophone.report(roomID, next)
        }
      } catch (error) {
        throw callError(error)
      }
      // The page closed or the call ended while the device was switching: release it.
      if (!still() || (managed && calls.snapshot().active?.room !== roomID)) {
        stopLocalCapture(room)
        await encryption.close()
        return
      }
      setRevision(value => value + 1)
    })
  }
  const toggle = (source: Source) => switchMedia(source, now => !now, true)
  // The microphone switched in the system's call banner (iOS).
  const followSystem = useEffectEvent((enabled: boolean) => switchMedia('microphone', () => enabled, false))
  useEffect(() => systemMicrophone.subscribe((changed, enabled) => {
    if (changed === roomID)
      followSystem(enabled)
  }), [roomID])
  return <>
    <CallMediaRow
      microphone={microphone}
      speaker={active?.media.speaker}
      camera={camera}
      disabled={disabled}
      onMicrophone={() => toggle('microphone')}
      onSpeaker={() => {
        void task.run(async current => {
          const enabled = active?.media.speaker === false
          await setCallSpeaker(enabled)
          if (enabled)
            await room.startAudio()
          if (current() && mediaActive.current)
            calls.setMediaPreference(roomID, 'speaker', enabled)
        })
      }}
      onCamera={() => toggle('camera')}
    />
    <CallControl label={tr('call.hangUp')} icon='phone' tone='red' disabled={dropped} onPress={hangUp} />
  </>
}
