import { Platform } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { AudioDeviceModule, AudioEngineMuteMode, AudioSession, setupIOSAudioManagement, type AppleAudioConfiguration } from '@livekit/react-native'
import { prepareAudio, setCallSpeaker } from './platform'
jest.mock('@livekit/react-native', () => ({ AudioDeviceModule: { setMuteMode: jest.fn(async () => {}) }, AudioEngineMuteMode: { InputMixer: 2 }, registerGlobals: () => {}, setupIOSAudioManagement: jest.fn(), VideoTrack: () => null, AudioSession: { getAudioOutputs: jest.fn(), selectAudioOutput: jest.fn(), setAppleAudioConfiguration: jest.fn(), startAudioSession: jest.fn(), stopAudioSession: jest.fn() } }))
jest.mock('livekit-client', () => ({ Track: { Kind: { Video: 'video' } } }))
it('selects actual Android speaker and earpiece routes; fails without a receiver', async () => {
  const previous = Platform.OS
  Platform.OS = 'android'
  try {
    jest.mocked(AudioSession.getAudioOutputs).mockResolvedValue(['speaker', 'earpiece'])
    await setCallSpeaker(true)
    expect(AudioSession.selectAudioOutput).toHaveBeenLastCalledWith('speaker')
    await setCallSpeaker(false)
    expect(AudioSession.selectAudioOutput).toHaveBeenLastCalledWith('earpiece')
    jest.mocked(AudioSession.getAudioOutputs).mockResolvedValue(['speaker'])
    await expect(setCallSpeaker(false)).rejects.toThrow('当前设备没有可用听筒或耳机')
  } finally {
    Platform.OS = previous
  }
})
it('installs the call\'s receiver or speaker policy, muted included, and routes there', async () => {
  const previous = Platform.OS
  Platform.OS = 'ios'
  try {
    // Before connecting: the policy the audio module applies at every capture change.
    await prepareAudio(false)
    const receiver: AppleAudioConfiguration = { audioCategory: 'playAndRecord', audioCategoryOptions: ['mixWithOthers', 'allowBluetooth', 'allowBluetoothA2DP', 'allowAirPlay'], audioMode: 'voiceChat' }
    expect(setupIOSAudioManagement).toHaveBeenLastCalledWith(false, {
      recording: receiver,
      recordingWithoutVoiceProcessing: { ...receiver, audioMode: 'default' },
      // Muted, it stays on playAndRecord: plain playback could not use the receiver.
      playout: receiver,
    })
    expect(AudioSession.startAudioSession).toHaveBeenCalled()
    // Muting stays inside WebRTC, off the system's call screen (CallKit).
    expect(AudioDeviceModule.setMuteMode).toHaveBeenCalledWith(AudioEngineMuteMode.InputMixer)
    await setCallSpeaker(true)
    const speaker: AppleAudioConfiguration = { ...receiver, audioCategoryOptions: [...receiver.audioCategoryOptions!, 'defaultToSpeaker'], audioMode: 'videoChat' }
    expect(setupIOSAudioManagement).toHaveBeenLastCalledWith(true, expect.objectContaining({ recording: speaker, playout: speaker }))
    expect(AudioSession.setAppleAudioConfiguration).toHaveBeenLastCalledWith(speaker)
    expect(AudioSession.selectAudioOutput).toHaveBeenLastCalledWith('force_speaker')
    await setCallSpeaker(false)
    expect(AudioSession.setAppleAudioConfiguration).toHaveBeenLastCalledWith(receiver)
    expect(AudioSession.selectAudioOutput).toHaveBeenLastCalledWith('default')
  } finally {
    Platform.OS = previous
  }
})
