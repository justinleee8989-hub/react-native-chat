import React, { type Dispatch, type RefObject, type SetStateAction } from 'react'
import { Platform, View } from 'react-native'
import type { Room } from 'livekit-client'
import { calls } from '../../application/store'
import { useT } from '../../i18n'
import type { useTask } from '../../shared/useTask'
import { CallControl } from '../CallPresentation'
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
}
export function CallMediaControls ({ room, encryption, task, mediaActive, active, roomID, managed, snapshot, setRevision, hangUp, dropped }: Props) {
  const tr = useT()
  const disabled = task.busy || snapshot.state !== 'connected'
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
    <View style={{ flexDirection: 'row', gap: 26, marginBottom: 34 }}>
      <CallControl
        label={snapshot.microphone ? tr('call.microphone') : tr('call.muted')}
        icon={snapshot.microphone ? 'mic' : 'micOff'}
        active={snapshot.microphone}
        disabled={disabled}
        onPress={() => toggle('microphone')}
      />
      <CallControl
        label={Platform.OS === 'web' ? tr('call.sound') : tr('call.speaker')}
        icon='speaker'
        active={active?.media.speaker !== false}
        disabled={disabled}
        onPress={() => {
          void task.run(async current => {
            const enabled = active?.media.speaker === false
            await setCallSpeaker(enabled)
            if (enabled)
              await room.startAudio()
            if (current() && mediaActive.current)
              calls.setMediaPreference(roomID, 'speaker', enabled)
          })
        }}
      />
      <CallControl
        label={tr('call.camera')}
        icon='video'
        active={snapshot.camera}
        disabled={disabled}
        onPress={() => toggle('camera')}
      />
    </View>
    <CallControl label={tr('call.hangUp')} icon='phone' tone='red' disabled={dropped} onPress={hangUp} />
  </>
}
