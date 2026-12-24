import React from 'react'
import { Platform } from 'react-native'
import { AudioDeviceModule, AudioEngineMuteMode, AudioSession, registerGlobals, setupIOSAudioManagement, VideoTrack, type AppleAudioCategoryOption, type AppleAudioConfiguration } from '@livekit/react-native'
import { Track, type Participant, type TrackPublication } from 'livekit-client'
import { ProductError } from '../shared/product-error'
registerGlobals()
// LiveKit's default iOS policy (setupIOSAudioManagement, as registerGlobals sets it up) prefers the
// speaker, and while the microphone is off it plays back only (the playback category), which can
// reach neither the receiver nor an output override. A call installs its own policy instead, before
// it connects: playAndRecord whether or not it records, on the receiver (voiceChat) or the speaker
// (videoChat with defaultToSpeaker). The audio module applies it at every capture change, so muting
// keeps the route. The options are LiveKit's own (playAndRecordOptions in its AudioManager).
const callOptions: AppleAudioCategoryOption[] = ['mixWithOthers', 'allowBluetooth', 'allowBluetoothA2DP', 'allowAirPlay']
function callAudio (speaker: boolean, mode?: AppleAudioConfiguration['audioMode']): AppleAudioConfiguration {
  return {
    audioCategory: 'playAndRecord',
    audioCategoryOptions: speaker ? [...callOptions, 'defaultToSpeaker'] : callOptions,
    audioMode: mode ?? (speaker ? 'videoChat' : 'voiceChat'),
  }
}
function setIOSCallPolicy (speaker: boolean) {
  setupIOSAudioManagement(speaker, {
    recording: callAudio(speaker),
    // Without Apple's voice processing the call modes play quieter: LiveKit's default keeps 'default'.
    recordingWithoutVoiceProcessing: callAudio(speaker, 'default'),
    playout: callAudio(speaker),
  })
}
export async function prepareAudio (speaker: boolean) {
  // setupIOSAudioManagement does nothing elsewhere, as in releaseAudio.
  setIOSCallPolicy(speaker)
  // The microphone is muted in WebRTC's own input mixer, not as the iPhone's input (voice
  // processing): iOS mirrors that one in the system's call screen (CallKit), whose mute the app
  // does not follow, and the two then undid each other without end (the button flashed).
  if (Platform.OS === 'ios')
    try {
      await AudioDeviceModule.setMuteMode(AudioEngineMuteMode.InputMixer)
    } catch {}
  await AudioSession.startAudioSession()
}
export async function releaseAudio () {
  await AudioSession.stopAudioSession()
  // Back to LiveKit's default policy once the call is over (prepareAudio).
  setupIOSAudioManagement()
}
export async function setCallSpeaker (enabled: boolean) {
  if (Platform.OS === 'ios') {
    // For the capture changes still to come, then for the session as it is now.
    setIOSCallPolicy(enabled)
    await AudioSession.setAppleAudioConfiguration(callAudio(enabled))
    await AudioSession.selectAudioOutput(enabled ? 'force_speaker' : 'default')
    return
  }
  const outputs = await AudioSession.getAudioOutputs()
  const desired = enabled
    ? 'speaker'
    : ['earpiece', 'headset', 'bluetooth'].find(output => outputs.includes(output))
  if (!desired || !outputs.includes(desired))
    throw new ProductError(enabled ? 'call.noSpeaker' : 'call.noEarpiece')
  await AudioSession.selectAudioOutput(desired)
}
export function MediaTrack ({
  publication,
  participant,
  layout,
}: {
  publication: TrackPublication
  track: TrackPublication['track']
  participant: Participant
  audible?: boolean
  layout?: 'stage' | 'inset'
}) {
  if (publication.kind !== Track.Kind.Video)
    return null
  return (
    <VideoTrack
      trackRef={{ participant, publication, source: publication.source }}
      style={{ width: '100%', height: '100%' }}
      // Android draws each video on its own surface: the corner one has to sit above the stage.
      zOrder={layout === 'inset' ? 1 : 0}
    />
  )
}
