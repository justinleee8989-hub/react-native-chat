import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { useSystemCalls } from './system-calls.android'

let mockActive: any
let mockActions: { type: 'answer' | 'decline', room: string }[] = []
let mockActionListener: (() => void) | undefined
let appStateListener: ((state: string) => void) | undefined
const mockCallListeners = new Set<() => void>()
const mockNative = { ring: jest.fn(), stopRinging: jest.fn() }
const mockDecline = jest.fn()
const mockAcceptWhenListed = jest.fn()

jest.mock('../../../modules/call-keep-alive', () => ({
  __esModule: true,
  default: {
    start: () => true,
    stop: () => {},
    ring: (...args: unknown[]) => mockNative.ring(...args),
    stopRinging: () => mockNative.stopRinging(),
    takeCallActions: () => mockActions.splice(0),
    addListener: (_event: string, listener: () => void) => {
      mockActionListener = listener
      return { remove: () => {
        mockActionListener = undefined
      } }
    },
  },
}))
jest.mock('../i18n', () => ({ useT: () => (key: string) => key }))
jest.mock('./accept-when-listed', () => ({ acceptWhenListed: (...args: unknown[]) => mockAcceptWhenListed(...args) }))
jest.mock('../application/store', () => ({
  useOpenIMSelector: (select: (state: any) => unknown) => select({ conversations: [
    { conversationType: 1, userID: 'bob', showName: 'Bob' }, { conversationType: 3, groupID: 'g', showName: 'Group' }] }),
  calls: {
    snapshot: () => ({ active: mockActive }),
    subscribe: (listener: () => void) => {
      mockCallListeners.add(listener)
      return () => mockCallListeners.delete(listener)
    },
    decline: async (room: string) => mockDecline(room),
  },
}))

const changed = () => act(() => mockCallListeners.forEach(listener => listener()))
const setAppState = (state: string) => act(() => {
  Object.defineProperty(AppState, 'currentState', { value: state, configurable: true })
  appStateListener?.(state)
})

beforeEach(() => {
  jest.clearAllMocks()
  mockActive = undefined
  mockActions = []
  mockCallListeners.clear()
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListener = listener as (state: string) => void
    return { remove: () => {} } as any
  })
})

it('rings in the notification only while a call rings with the app away', async () => {
  const { unmount } = await renderHook(() => useSystemCalls())
  mockActive = { room: 'r1', peer: 'bob', phase: 'incoming' }
  await changed()
  expect(mockNative.ring).not.toHaveBeenCalled()
  await setAppState('background')
  expect(mockNative.ring).toHaveBeenCalledWith('r1', 'Bob', 'call.inviting', 'call.incomingChannel')
  await changed()
  expect(mockNative.ring).toHaveBeenCalledTimes(1)
  // Back in front, the app rings itself.
  await setAppState('active')
  expect(mockNative.stopRinging).toHaveBeenCalledTimes(1)
  await setAppState('background')
  expect(mockNative.ring).toHaveBeenCalledTimes(2)
  // Answered elsewhere, canceled or missed: it stops.
  mockActive = undefined
  await changed()
  expect(mockNative.stopRinging).toHaveBeenCalledTimes(2)
  mockActive = { room: 'r2', groupID: 'g', peer: 'carol', phase: 'incoming' }
  await changed()
  expect(mockNative.ring).toHaveBeenLastCalledWith('r2', 'Group', 'call.inviting', 'call.incomingChannel')
  await unmount()
  expect(mockNative.stopRinging).toHaveBeenCalledTimes(3)
})

it('does not ring for a call placed or connected here', async () => {
  await renderHook(() => useSystemCalls())
  await setAppState('background')
  mockActive = { room: 'r1', peer: 'bob', phase: 'outgoing' }
  await changed()
  mockActive = { room: 'r1', peer: 'bob', phase: 'connected' }
  await changed()
  expect(mockNative.ring).not.toHaveBeenCalled()
})

it('answers or declines as the user did in the notification, also before it listened', async () => {
  mockActions = [{ type: 'answer', room: 'r1' }]
  await renderHook(() => useSystemCalls())
  expect(mockAcceptWhenListed).toHaveBeenCalledWith('r1')
  mockActions = [{ type: 'decline', room: 'r2' }]
  await act(() => mockActionListener!())
  expect(mockDecline).toHaveBeenCalledWith('r2')
  expect(mockAcceptWhenListed).toHaveBeenCalledTimes(1)
})
