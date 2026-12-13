import React, { type Dispatch, type RefObject, type SetStateAction } from 'react'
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
  const toggle = (source: Source) => {
    void task.run(async current => {
      const still = () => current() && mediaActive.current
      try {
        const enabled = !(source === 'microphone' ? room.localParticipant.isMicrophoneEnabled : room.localParticipant.isCameraEnabled)
        await setCapture(source, enabled, still)
        if (still())
          calls.setMediaPreference(roomID, source, enabled)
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
