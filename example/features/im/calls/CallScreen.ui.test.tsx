import React from 'react'
import { AppState, Platform } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { ServerError } from '../shared/product-error'
import { showProductToast } from '../shared/ProductToast'
import CallScreen from './CallScreen'
import { createCallEncryption } from './encryption'
import type { CallEncryption } from './encryption-types'
import { systemMicrophone } from './system-microphone'

const mockRouter = { canGoBack: jest.fn(() => true), back: jest.fn(), replace: jest.fn() }
const mockConnect = jest.fn(() => Promise.resolve())
const mockToken = jest.fn(() => Promise.resolve({ serverUrl: 'ws://rtc', token: 'call' }))
// Stable, as the real store and useTask are: new ones each render would loop.
// Stable too: a new session each render would restart the call's connection.
const mockOpenIM = { session: { userID: 'me', imToken: 'session' }, config: { chat: 'http://chat' }, conversations: [] }
let mockCallState: { active?: object, notice?: string } = { active: undefined }
const mockCallListeners = new Set<() => void>()
const mockTask = { run: (action: (current: () => boolean) => unknown) => Promise.resolve(action(() => true)), error: '', busy: false }
let mockFocus = false
const mockPeerLeft = jest.fn()
const mockParams: { room: string, expires: string, managed?: string } = { room: 'imcall-00000000-0000-4000-8000-000000000001', expires: String(Date.now() + 600_000) }
type MockRoom = { state: string, remoteParticipants: Map<string, object>, handlers: Map<string, (() => void)[]> }
const mockRooms: MockRoom[] = []
// Back puts the app away only where put-away.android.ts says so; elsewhere it is undefined.
let mockPutAway: (() => void) | undefined
jest.mock('./put-away', () => ({
  get putAwayCall () {
    return mockPutAway
  },
}))
jest.mock('./encryption', () => ({ createCallEncryption: jest.fn() }))

jest.mock('expo-router', () => {
  const { useEffect } = jest.requireActual<typeof import('react')>('react')
  return {
    useLocalSearchParams: () => mockParams,
    useRouter: () => mockRouter,
    // Off unless a test asks for it, so the page does not start connecting.
    useFocusEffect: (effect: () => void | (() => void)) => useEffect(() => mockFocus ? effect() : undefined, [effect]),
  }
})
jest.mock('livekit-client', () => ({
  setLogLevel: () => {},
  RoomEvent: { TrackSubscribed: 'trackSubscribed', TrackUnsubscribed: 'trackUnsubscribed', ParticipantConnected: 'participantConnected', ParticipantDisconnected: 'participantDisconnected', ConnectionStateChanged: 'connectionStateChanged', TrackMuted: 'trackMuted', TrackUnmuted: 'trackUnmuted', LocalTrackPublished: 'localTrackPublished', LocalTrackUnpublished: 'localTrackUnpublished' },
  Room: class {
    state = 'disconnected'
    localParticipant = { isMicrophoneEnabled: false, isCameraEnabled: false, trackPublications: new Map(), identity: 'me' }
    remoteParticipants = new Map()
    handlers = new Map<string, (() => void)[]>()
    constructor () {
      mockRooms.push(this)
    }
    on (event: string, handler: () => void) {
      this.handlers.set(event, [...this.handlers.get(event) || [], handler])
    }
    off () {}
    connect = mockConnect
    disconnect () {
      return Promise.resolve()
    }
    startAudio () {
      return Promise.resolve()
    }
  },
}))
jest.mock('../application/store', () => ({
  calls: { snapshot: () => mockCallState, subscribe: (listener: () => void) => {
    mockCallListeners.add(listener); return () => {
      mockCallListeners.delete(listener)
    }
  }, mediaReady: () => {}, peerJoined: () => {}, peerLeft: (room: string) => mockPeerLeft(room), finish: () => Promise.resolve(), setMediaPreference: () => {} },
  useOpenIM: () => mockOpenIM,
}))
jest.mock('../auth/LoginScreen', () => () => null)
jest.mock('../application/directory', () => ({ directory: { member: () => Promise.resolve(undefined), users: () => Promise.resolve([]) } }))
jest.mock('../shared/ProductToast', () => ({ ProductToast: () => null, showProductToast: jest.fn() }))
jest.mock('../shared/useTask', () => ({ useTask: () => mockTask }))
let mockRequestClose: (() => void) | undefined
jest.mock('../ui/ProductModal', () => ({ ProductModal: ({ children, onRequestClose, visible }: { children: React.ReactNode, onRequestClose: () => void, visible?: boolean }) => {
  mockRequestClose = onRequestClose
  return visible === false ? null : children
} }))
jest.mock('./CallPresentation', () => ({
  callConnectionLabel: () => 'call.preparing',
  CallPresentation: ({ children, status, media, stage, inset, cameras }: { children: React.ReactNode, status: string, media?: React.ReactNode, stage?: React.ReactNode, inset?: React.ReactNode, cameras?: boolean }) => {
    const { Text } = require('react-native'); return <>{status ? <Text>{status}</Text> : null}{cameras ? <Text>cameras</Text> : null}{stage}{inset}{media}{children}</>
  },
  CallControl: ({ label, onPress, disabled }: { label: string, onPress: () => void, disabled?: boolean }) => {
    const { Pressable, Text } = require('react-native'); return <Pressable accessibilityRole='button' disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable>
  },
  CallMediaRow: ({ microphone, disabled, onMicrophone, onSpeaker, onCamera }: { microphone?: boolean, disabled?: boolean, onMicrophone?: () => void, onSpeaker?: () => void, onCamera?: () => void }) => {
    const { Pressable, Text } = require('react-native')
    const tr = require('../i18n').useT()
    const button = (label: string, onPress?: () => void) => <Pressable key={label} accessibilityRole='button' disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable>
    return <>{button(microphone ? tr('call.microphone') : tr('call.muted'), onMicrophone)}{button(tr('call.speaker'), onSpeaker)}{button(tr('call.camera'), onCamera)}</>
  },
}))
jest.mock('./platform', () => ({
  MediaTrack: ({ publication, layout }: { publication: { kind: string, trackSid: string, track?: { id?: string } }, layout?: string }) => {
    const { Text } = require('react-native'); return publication.kind === 'video' ? <Text>{`${layout || 'list'} ${publication.trackSid}`}</Text> : <Text>{publication.track?.id || 'audio pending'}</Text>
  }, prepareAudio: () => Promise.resolve(), releaseAudio: () => Promise.resolve(), setCallSpeaker: () => Promise.resolve() }))
jest.mock('./token-api', () => ({ requestCallToken: () => mockToken() }))
jest.mock('./media-setup', () => ({ applyInitialMedia: () => Promise.resolve(), stopLocalCapture: () => {} }))

beforeEach(() => {
  // Every call is encrypted; by default its key exchange succeeds at once.
  jest.mocked(createCallEncryption).mockImplementation(() => ({ options: {}, start: () => Promise.resolve(), setMicrophone: () => Promise.resolve(), setCamera: () => Promise.resolve(), close: () => Promise.resolve() }))
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => {} } as ReturnType<typeof AppState.addEventListener>)
  mockFocus = false
  mockRouter.canGoBack.mockReturnValue(true)
  mockRouter.back.mockClear()
  mockRouter.replace.mockClear()
  mockConnect.mockReset().mockResolvedValue(undefined)
  mockToken.mockReset().mockResolvedValue({ serverUrl: 'ws://rtc', token: 'call' })
  mockParams.expires = String(Date.now() + 600_000)
  delete mockParams.managed
  mockOpenIM.session.userID = 'me'
  mockCallState = { active: undefined }
  mockCallListeners.clear()
  mockRooms.length = 0
  jest.mocked(showProductToast).mockClear()
})

it('hangs up back to the page it came from', async () => {
  const view = await render(<CallScreen />)
  await fireEvent.press(view.getByText('挂断'))
  expect(mockRouter.back).toHaveBeenCalledTimes(1)
  expect(mockRouter.replace).not.toHaveBeenCalled()
})

it('on Android, puts the app away on Back, and the call goes on', async () => {
  mockPutAway = jest.fn()
  try {
    await render(<CallScreen />)
    const disconnect = jest.spyOn(mockRooms.at(-1) as MockRoom & { disconnect (): Promise<void> }, 'disconnect')
    await act(() => mockRequestClose!())
    expect(mockPutAway).toHaveBeenCalledTimes(1)
    expect(mockRouter.back).not.toHaveBeenCalled()
    expect(disconnect).not.toHaveBeenCalled()
  } finally {
    mockPutAway = undefined
  }
})

it('ends the call on closing its page elsewhere (Escape on the web and the desktop)', async () => {
  await render(<CallScreen />)
  await act(() => mockRequestClose!())
  expect(mockRouter.back).toHaveBeenCalledTimes(1)
})

it('hangs up to the chat list when the call page was opened on its own', async () => {
  mockRouter.canGoBack.mockReturnValue(false)
  const view = await render(<CallScreen />)
  await fireEvent.press(view.getByText('挂断'))
  expect(mockRouter.back).not.toHaveBeenCalled()
  expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)/chats')
})

it('on Android, connects the call before its page shows, as in the background, where no frame comes', async () => {
  const os = Platform.OS
  Platform.OS = 'android'
  try {
    mockFocus = true
    const view = await render(<CallScreen />)
    await act(async () => {})
    expect(mockToken).toHaveBeenCalledTimes(1)
    expect(view.queryByText('挂断')).toBeNull()
    await act(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))))
    expect(view.getByText('挂断')).toBeTruthy()
  } finally {
    Platform.OS = os
  }
})

it('leaves to the chat list when a call page opened on its own fails to connect', async () => {
  mockFocus = true
  mockRouter.canGoBack.mockReturnValue(false)
  mockConnect.mockRejectedValue(new Error('could not establish signal connection'))
  await render(<CallScreen />)
  await act(async () => {})
  expect(showProductToast).toHaveBeenCalledTimes(1)
  expect(mockRouter.back).not.toHaveBeenCalled()
  expect(mockRouter.replace).toHaveBeenCalledWith('/(tabs)/chats')
})

it('leaves, saying why, when the server will not let this user join the call', async () => {
  mockFocus = true
  mockToken.mockRejectedValue(new ServerError({ errCode: 1002, errMsg: 'no permission' }, 200))
  await render(<CallScreen />)
  await act(async () => {})
  expect(showProductToast).toHaveBeenCalledWith('通话已结束')
  expect(mockConnect).not.toHaveBeenCalled()
  expect(mockRouter.back).toHaveBeenCalledTimes(1)
})

it('leaves, saying why, when the invitation has expired', async () => {
  mockFocus = true
  mockParams.expires = String(Date.now() - 1000)
  await render(<CallScreen />)
  await act(async () => {})
  expect(showProductToast).toHaveBeenCalledWith('通话邀请已过期或无效，请重新发起')
  expect(mockToken).not.toHaveBeenCalled()
  expect(mockRouter.back).toHaveBeenCalledTimes(1)
})

it('says the other side lost connection while the server gives them time to come back', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1]
  const emit = async (event: string) => act(async () => room.handlers.get(event)?.forEach(handler => handler()))
  room.state = 'connected'
  await emit('participantDisconnected')
  expect(view.queryByText('对方网络中断，等待重连')).toBeNull()
  room.remoteParticipants.set('peer', { identity: 'peer', trackPublications: new Map() })
  await emit('participantConnected')
  jest.useFakeTimers()
  try {
    room.remoteParticipants.clear()
    await emit('participantDisconnected')
    // Not at once: when they hang up, their media leaves a moment before the call's end arrives.
    expect(view.queryByText('对方网络中断，等待重连')).toBeNull()
    await act(async () => jest.advanceTimersByTime(1500))
    expect(view.getByText('对方网络中断，等待重连')).toBeTruthy()
    room.remoteParticipants.set('peer', { identity: 'peer', trackPublications: new Map() })
    await emit('participantConnected')
    expect(view.queryByText('对方网络中断，等待重连')).toBeNull()
  } finally {
    jest.useRealTimers()
  }
})
it('when the other side hangs up, says the call ended with their name, never that they dropped', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1]
  const emit = async (event: string) => act(async () => room.handlers.get(event)?.forEach(handler => handler()))
  room.state = 'connected'
  room.remoteParticipants.set('peer', { identity: 'peer', trackPublications: new Map() })
  await emit('participantConnected')
  jest.useFakeTimers()
  try {
    room.remoteParticipants.clear()
    await emit('participantDisconnected')
    await act(async () => jest.advanceTimersByTime(300))
    expect(view.queryByText('对方网络中断，等待重连')).toBeNull()
    await act(async () => {
      mockCallState = { active: undefined }
      mockCallListeners.forEach(listener => listener())
    })
    await act(async () => jest.advanceTimersByTime(1500))
    expect(view.queryByText('对方网络中断，等待重连')).toBeNull()
    expect(view.getByText('通话已结束')).toBeTruthy()
  } finally {
    jest.useRealTimers()
  }
})
it('says a dropped call on its page, then closes it by itself', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1]
  room.state = 'connected'
  await act(async () => room.handlers.get('connectionStateChanged')?.forEach(handler => handler()))
  jest.useFakeTimers()
  try {
    await act(async () => {
      mockCallState = { active: undefined, notice: 'call.droppedEnded' }
      mockCallListeners.forEach(listener => listener())
    })
    expect(view.getByText('连接中断，通话已结束')).toBeTruthy()
    expect(showProductToast).not.toHaveBeenCalled()
    expect(mockRouter.back).not.toHaveBeenCalled()
    await act(async () => jest.advanceTimersByTime(2000))
    expect(mockRouter.back).toHaveBeenCalledTimes(1)
  } finally {
    jest.useRealTimers()
  }
})
it('fills the page with the other camera, keeps your own in the corner, and drops a camera turned off', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1] as MockRoom & { localParticipant: { trackPublications: Map<string, object> } }
  const theirs: { kind: string, trackSid: string, isMuted: boolean, track?: object } = { kind: 'video', trackSid: 'TR_theirs', isMuted: false }
  const own = { kind: 'video', trackSid: 'TR_own', isMuted: false, track: {} }
  room.state = 'connected'
  room.remoteParticipants.set('peer', { identity: 'peer', trackPublications: new Map([['TR_theirs', theirs]]) })
  room.localParticipant.trackPublications.set('TR_own', own)
  // The status label is mocked to one text here, so a participant event renders the page again.
  const changed = () => act(async () => room.handlers.get('participantConnected')?.forEach(handler => handler()))
  // Theirs is published before it is subscribed: no video until it has a stream.
  await changed()
  expect(view.queryByText(/TR_theirs/)).toBeNull()
  expect(view.getByText('stage TR_own')).toBeTruthy()
  theirs.track = {}
  await changed()
  expect(view.getByText('stage TR_theirs')).toBeTruthy()
  expect(view.getByText('inset TR_own')).toBeTruthy()
  expect(view.queryByText('peer')).toBeNull()
  // A camera turned off stays published, muted: its last frame is not shown.
  theirs.isMuted = true
  await changed()
  expect(view.queryByText(/TR_theirs/)).toBeNull()
  expect(view.getByText('stage TR_own')).toBeTruthy()
  own.isMuted = true
  await changed()
  expect(view.queryByText(/TR_own/)).toBeNull()
  theirs.isMuted = false
  await changed()
  expect(view.getByText('stage TR_theirs')).toBeTruthy()
})
it('shows every camera in a group call', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, groupID: 'group', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1]
  room.state = 'connected'
  room.remoteParticipants.set('a', { identity: 'a', trackPublications: new Map([['TR_a', { kind: 'video', trackSid: 'TR_a', isMuted: false, track: {} }]]) })
  room.remoteParticipants.set('b', { identity: 'b', trackPublications: new Map([['TR_b', { kind: 'video', trackSid: 'TR_b', isMuted: true, track: {} }]]) })
  await act(async () => room.handlers.get('participantConnected')?.forEach(handler => handler()))
  expect(view.getByText('stage TR_a')).toBeTruthy()
  expect(view.getByText('cameras')).toBeTruthy()
  expect(view.getByText('a')).toBeTruthy()
  expect(view.queryByText(/TR_b/)).toBeNull()
  expect(view.queryByText('b')).toBeNull()
})

it('prepares encrypted media before connecting the room', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  let release!: () => void
  const start = jest.fn<CallEncryption['start']>(() => new Promise(resolve => {
    release = resolve
  }))
  const encryption: CallEncryption = { options: {}, start, setMicrophone: jest.fn<CallEncryption['setMicrophone']>(), setCamera: jest.fn<CallEncryption['setCamera']>(), close: jest.fn<CallEncryption['close']>().mockResolvedValue(undefined) }
  jest.mocked(createCallEncryption).mockReturnValueOnce(encryption)
  const view = await render(<CallScreen />)
  await act(async () => {})
  expect(start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ conversationID: 'si_me_peer', roomID: mockParams.room }))
  expect(mockConnect).not.toHaveBeenCalled()
  await act(async () => release())
  expect(mockConnect).toHaveBeenCalledTimes(1)
  await view.unmount()
  expect(encryption.close).toHaveBeenCalled()
})
it('does not connect or fall back when encryption preparation fails', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const encryption: CallEncryption = { options: {}, start: jest.fn<CallEncryption['start']>().mockRejectedValue(new Error('key unavailable')), setMicrophone: jest.fn<CallEncryption['setMicrophone']>(), setCamera: jest.fn<CallEncryption['setCamera']>(), close: jest.fn<CallEncryption['close']>().mockResolvedValue(undefined) }
  jest.mocked(createCallEncryption).mockReturnValueOnce(encryption)
  await render(<CallScreen />)
  await act(async () => {})
  expect(mockConnect).not.toHaveBeenCalled()
  expect(encryption.close).toHaveBeenCalled()
  expect(showProductToast).toHaveBeenCalledTimes(1)
})


it('prepares a direct encrypted call using the OpenIM Unicode conversation order', async () => {
  mockFocus = true
  mockParams.managed = '1'
  mockOpenIM.session.userID = '\u{10000}'
  mockCallState.active = { room: mockParams.room, peer: '\ue000', phase: 'connected', media: { microphone: true, camera: false, speaker: true } }
  const start = jest.fn<CallEncryption['start']>().mockResolvedValue(undefined)
  const encryption: CallEncryption = { options: {}, start, setMicrophone: jest.fn<CallEncryption['setMicrophone']>(), setCamera: jest.fn<CallEncryption['setCamera']>(), close: jest.fn<CallEncryption['close']>().mockResolvedValue(undefined) }
  jest.mocked(createCallEncryption).mockReturnValueOnce(encryption)
  const view = await render(<CallScreen />)
  await act(async () => {})
  expect(start).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ conversationID: 'si_\ue000_\u{10000}', peerID: '\ue000' }))
  expect(mockConnect).toHaveBeenCalledTimes(1)
  await view.unmount()
})


it('attaches audio when a stable SDK publication receives or replaces its track', async () => {
  mockFocus = true
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: false, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1]
  const audio: { kind: string, trackSid: string, track?: { id: string } } = { kind: 'audio', trackSid: 'TR_audio' }
  room.remoteParticipants.set('peer', { identity: 'peer', trackPublications: new Map([['TR_audio', audio]]) })
  const emit = async (event: string) => act(async () => room.handlers.get(event)?.forEach(handler => handler()))
  await emit('participantConnected')
  expect(view.getByText('audio pending')).toBeTruthy()
  audio.track = { id: 'first remote audio' }
  await emit('trackSubscribed')
  expect(view.getByText('first remote audio')).toBeTruthy()
  audio.track = { id: 'replacement remote audio' }
  await emit('trackSubscribed')
  expect(view.getByText('replacement remote audio')).toBeTruthy()
  expect(view.queryByText('first remote audio')).toBeNull()
  audio.track = undefined
  await emit('trackUnsubscribed')
  expect(view.queryByText('replacement remote audio')).toBeNull()
})

it('updates microphone controls when LiveKit mutates the same participant', async () => {
  mockFocus = true
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: false, camera: false, speaker: true } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1] as MockRoom & { localParticipant: { isMicrophoneEnabled: boolean } }
  expect(view.getByText('已静音')).toBeTruthy()
  room.state = 'connected'
  room.localParticipant.isMicrophoneEnabled = true
  await act(async () => room.handlers.get('trackUnmuted')?.forEach(handler => handler()))
  expect(view.getByText('麦克风')).toBeTruthy()
  expect(view.queryByText('已静音')).toBeNull()
  room.localParticipant.isMicrophoneEnabled = false
  await act(async () => room.handlers.get('trackMuted')?.forEach(handler => handler()))
  expect(view.getByText('已静音')).toBeTruthy()
})

it('follows the microphone switched in the system call banner, and tells it the page\'s own', async () => {
  mockFocus = true
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: false } }
  const setMicrophone = jest.fn<CallEncryption['setMicrophone']>()
  const encryption: CallEncryption = { options: {}, start: () => Promise.resolve(), setMicrophone, setCamera: jest.fn<CallEncryption['setCamera']>(), close: jest.fn<CallEncryption['close']>().mockResolvedValue(undefined) }
  jest.mocked(createCallEncryption).mockReturnValueOnce(encryption)
  const report = jest.fn()
  systemMicrophone.setReport(report)
  try {
    const view = await render(<CallScreen />)
    await act(async () => {})
    const room = mockRooms[mockRooms.length - 1] as MockRoom & { localParticipant: { isMicrophoneEnabled: boolean } }
    room.state = 'connected'
    room.localParticipant.isMicrophoneEnabled = true
    setMicrophone.mockClear()
    await act(async () => systemMicrophone.changed(mockParams.room, false))
    expect(setMicrophone).toHaveBeenCalledWith(false, expect.any(Function))
    expect(report).not.toHaveBeenCalled()
    room.localParticipant.isMicrophoneEnabled = false
    await act(async () => systemMicrophone.changed('another-room', true))
    expect(setMicrophone).toHaveBeenCalledTimes(1)
    await act(async () => room.handlers.get('trackMuted')?.forEach(handler => handler()))
    await act(async () => fireEvent.press(view.getByText('已静音')))
    expect(setMicrophone).toHaveBeenLastCalledWith(true, expect.any(Function))
    expect(report).toHaveBeenCalledWith(mockParams.room, true)
    await view.unmount()
  } finally {
    systemMicrophone.setReport(undefined)
  }
})

it('asks the server after the call at once when the other side leaves or the room closes', async () => {
  mockFocus = true
  mockCallState.active = { room: mockParams.room, peer: 'peer', phase: 'connected', media: { microphone: true, camera: false, speaker: false } }
  const view = await render(<CallScreen />)
  await act(async () => {})
  const room = mockRooms[mockRooms.length - 1]
  mockPeerLeft.mockClear()
  await act(async () => room.handlers.get('participantDisconnected')?.forEach(handler => handler()))
  expect(mockPeerLeft).toHaveBeenLastCalledWith(mockParams.room)
  room.state = 'disconnected'
  await act(async () => room.handlers.get('connectionStateChanged')?.forEach(handler => handler()))
  expect(mockPeerLeft).toHaveBeenCalledTimes(2)
  await view.unmount()
})
