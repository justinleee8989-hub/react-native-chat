import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { useSystemCalls } from './system-calls.ios'
import { systemMicrophone } from './system-microphone'

let mockState: any
let mockActive: any
let mockAvailable = true
let mockToken = ''
const mockCallListeners = new Set<() => void>()
const mockNativeListeners: Record<string, ((event: any) => void) | undefined> = {}
const mockNative = { enable: jest.fn(), disable: jest.fn(), setNames: jest.fn(), reportEnded: jest.fn(), setMuted: jest.fn() }
const mockCalls = { accept: jest.fn(), decline: jest.fn(), finish: jest.fn(), recheck: jest.fn(), setMediaPreference: jest.fn() }
const mockRegister = jest.fn()
let mockSigningOut: ((session: any, url: string) => Promise<void>) | undefined
let appStateListener: ((state: string) => void) | undefined

jest.mock('../../../modules/xim-call-kit', () => ({
  __esModule: true,
  default: {
    available: async () => mockAvailable,
    enable: async () => mockNative.enable(),
    disable: async () => {
      mockNative.disable()
      mockToken = ''
    },
    token: async () => mockToken,
    setNames: async (names: unknown) => mockNative.setNames(names),
    reportEnded: async (room: string, outcome: string) => mockNative.reportEnded(room, outcome),
    setMuted: async (room: string, muted: boolean) => mockNative.setMuted(room, muted),
    addListener: (event: string, listener: (event: any) => void) => {
      mockNativeListeners[event] = listener
      return { remove: () => {
        mockNativeListeners[event] = undefined
      } }
    },
  },
}))
jest.mock('./voip-api', () => ({ registerVoIPToken: async (...args: unknown[]) => mockRegister(...args) }))
jest.mock('../application/store', () => ({
  useOpenIMSelector: (select: (state: any) => unknown) => select(mockState),
  onSigningOut: (listener: any) => {
    mockSigningOut = listener
    return () => {
      mockSigningOut = undefined
    }
  },
  calls: {
    snapshot: () => ({ active: mockActive }),
    subscribe: (listener: () => void) => {
      mockCallListeners.add(listener)
      return () => mockCallListeners.delete(listener)
    },
    recheck: () => mockCalls.recheck(),
    accept: async () => mockCalls.accept(),
    decline: async (room: string) => mockCalls.decline(room),
    finish: async () => mockCalls.finish(),
    setMediaPreference: (...args: unknown[]) => mockCalls.setMediaPreference(...args),
  },
}))

const session = { userID: 'alice', chatToken: 'chat-token' }
const emit = (event: any) => act(() => mockNativeListeners.onEvent!(event))
const changed = () => mockCallListeners.forEach(listener => listener())

beforeEach(() => {
  jest.clearAllMocks()
  mockAvailable = true
  mockToken = 'voip-token'
  mockActive = undefined
  mockCallListeners.clear()
  mockState = { session, status: 'connected', config: { chat: 'http://chat' }, conversations: [
    { conversationType: 1, userID: 'bob', showName: 'Bob' }, { conversationType: 3, groupID: 'g', showName: 'Group' }] }
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListener = listener as (state: string) => void
    return { remove: () => {
      appStateListener = undefined
    } } as never
  })
})

it('registers the VoIP token where the system has the call banner, and keeps the one-to-one names', async () => {
  await renderHook(() => useSystemCalls())
  await act(async () => {})
  expect(mockNative.enable).toHaveBeenCalled()
  expect(mockRegister).toHaveBeenCalledWith(session, 'http://chat', 'voip-token')
  expect(mockNative.setNames).toHaveBeenCalledWith({ bob: 'Bob' })
})

it('turns the call banner off before iOS 17.4 and takes a token given before back', async () => {
  mockAvailable = false
  await renderHook(() => useSystemCalls())
  await act(async () => {})
  expect(mockNative.enable).not.toHaveBeenCalled()
  expect(mockNative.disable).toHaveBeenCalled()
  expect(mockRegister).toHaveBeenCalledWith(session, 'http://chat', '')
})

it('answers the call answered in the call banner once it is listed here', async () => {
  await renderHook(() => useSystemCalls())
  await emit({ type: 'answer', room: 'r1' })
  expect(mockCalls.accept).not.toHaveBeenCalled()
  mockActive = { room: 'r1', phase: 'incoming' }
  await act(async () => changed())
  expect(mockCalls.accept).toHaveBeenCalledTimes(1)
})

it('declines and ends as the call banner says', async () => {
  await renderHook(() => useSystemCalls())
  await emit({ type: 'decline', room: 'r1' })
  expect(mockCalls.decline).toHaveBeenCalledWith('r1')
  mockActive = { room: 'r2', phase: 'connected' }
  await emit({ type: 'hangUp', room: 'r2' })
  expect(mockCalls.finish).toHaveBeenCalledTimes(1)
  await emit({ type: 'hangUp', room: 'other' })
  expect(mockCalls.finish).toHaveBeenCalledTimes(1)
})

it('waits for a session before acting on the call banner', async () => {
  mockState.session = undefined
  const { rerender } = await renderHook(() => useSystemCalls())
  await emit({ type: 'decline', room: 'r1' })
  expect(mockCalls.decline).not.toHaveBeenCalled()
  mockState = { ...mockState, session }
  await rerender({})
  expect(mockCalls.decline).toHaveBeenCalledWith('r1')
})

it('ends the call banner\'s call once the call it showed is over here', async () => {
  await renderHook(() => useSystemCalls())
  await emit({ type: 'incoming', room: 'r1' })
  expect(mockCalls.recheck).toHaveBeenCalled()
  mockActive = { room: 'r1', phase: 'incoming' }
  await act(async () => changed())
  expect(mockNative.reportEnded).not.toHaveBeenCalled()
  mockActive = undefined
  await act(async () => changed())
  expect(mockNative.reportEnded).toHaveBeenCalledWith('r1', 'ended')
})

it('stops a call ringing in the call banner when the app comes to the front, not an answered one', async () => {
  await renderHook(() => useSystemCalls())
  await emit({ type: 'incoming', room: 'r1' })
  await emit({ type: 'answer', room: 'r2' })
  await act(async () => appStateListener!('active'))
  expect(mockNative.reportEnded.mock.calls).toEqual([['r1', 'ended']])
})

it('takes the token back on signing out', async () => {
  await renderHook(() => useSystemCalls())
  await mockSigningOut!(session, 'http://chat')
  expect(mockNative.disable).toHaveBeenCalled()
  expect(mockRegister).toHaveBeenLastCalledWith(session, 'http://chat', '')
})

it('keeps the microphone the same in the call banner and the call page', async () => {
  const view = await renderHook(() => useSystemCalls())
  const seen: [string, boolean][] = []
  const unsubscribe = systemMicrophone.subscribe((room, enabled) => seen.push([room, enabled]))
  await emit({ type: 'mute', room: 'r1', muted: true })
  await emit({ type: 'mute', room: 'r1', muted: false })
  expect(seen).toEqual([['r1', false], ['r1', true]])
  systemMicrophone.report('r1', false)
  expect(mockNative.setMuted).toHaveBeenCalledWith('r1', true)
  unsubscribe()
  await view.unmount()
  systemMicrophone.report('r1', true)
  expect(mockNative.setMuted).toHaveBeenCalledTimes(1)
})

it('connects a call muted in the call banner before it was listed here as muted', async () => {
  await renderHook(() => useSystemCalls())
  await emit({ type: 'answer', room: 'r1' })
  await emit({ type: 'mute', room: 'r1', muted: true })
  expect(mockCalls.setMediaPreference).toHaveBeenLastCalledWith('r1', 'microphone', false)
  mockCalls.setMediaPreference.mockClear()
  mockActive = { room: 'r1', phase: 'incoming', media: { microphone: true, camera: false, speaker: false } }
  await act(async () => changed())
  expect(mockCalls.setMediaPreference).toHaveBeenCalledWith('r1', 'microphone', false)
  // Once listed, the call page keeps it.
  mockCalls.setMediaPreference.mockClear()
  await act(async () => changed())
  expect(mockCalls.setMediaPreference).not.toHaveBeenCalled()
})
