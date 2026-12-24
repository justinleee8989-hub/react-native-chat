import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook, waitFor } from '@testing-library/react-native'
import { usePushNotifications } from './push-notifications.ios'

const mockNavigate = jest.fn()
let mockState: any
let mockShown = ''
let mockResponse: any = null
let mockPermission: any
// Calls only: the implementations are around them (the suite resets mocks between tests).
const mockRequest = jest.fn()
const mockToken = jest.fn()
const mockSetBadge = jest.fn()
const mockDismiss = jest.fn()
const mockPush = { register: jest.fn(), background: jest.fn(), badge: jest.fn() }
const mockCategory = jest.fn()
const mockDismissOne = jest.fn()
let mockPresented: any[] = []
let mockCall: any
const mockCallListeners = new Set<() => void>()
const mockCalls = { accept: jest.fn(), decline: jest.fn(), recheck: jest.fn() }
let appStateListener: ((state: string) => void) | undefined

jest.mock('expo-notifications', () => ({
  setNotificationHandler: jest.fn(),
  getPermissionsAsync: async () => mockPermission,
  requestPermissionsAsync: async () => {
    mockRequest()
    return { granted: true }
  },
  getDevicePushTokenAsync: async () => {
    mockToken()
    return { type: 'ios', data: 'apns-token' }
  },
  useLastNotificationResponse: () => mockResponse,
  setBadgeCountAsync: async (count: number) => {
    mockSetBadge(count)
    return true
  },
  dismissAllNotificationsAsync: async () => {
    mockDismiss()
  },
  setNotificationCategoryAsync: async (...args: unknown[]) => mockCategory(...args),
  getPresentedNotificationsAsync: async () => mockPresented,
  dismissNotificationAsync: async (id: string) => mockDismissOne(id),
}))
jest.mock('../i18n', () => ({ useT: () => (key: string) => key }))
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate }) }))
jest.mock('./store', () => ({
  pushNotifications: {
    register: async (token: string) => mockPush.register(token),
    background: async (background: boolean) => mockPush.background(background),
    badge: async (count: number) => mockPush.badge(count),
  },
  useShownConversationID: () => mockShown,
  calls: {
    snapshot: () => ({ active: mockCall }),
    subscribe: (listener: () => void) => {
      mockCallListeners.add(listener)
      return () => mockCallListeners.delete(listener)
    },
    recheck: () => mockCalls.recheck(),
    accept: async () => mockCalls.accept(),
    decline: async (room: string) => mockCalls.decline(room),
  },
  useOpenIMSelector: (select: (state: any) => unknown) => select(mockState),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockResponse = null
  mockShown = ''
  mockPresented = []
  mockCall = undefined
  mockCallListeners.clear()
  mockPermission = { granted: false, canAskAgain: true }
  mockState = { session: { userID: 'nox' }, status: 'connected', conversations: [{ unreadCount: 2, recvMsgOpt: 0 }, { unreadCount: 1, recvMsgOpt: 0 }] }
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    appStateListener = listener as (state: string) => void
    const remove = () => {
      appStateListener = undefined
    }
    return { remove } as never
  })
})

it('asks once, then gives the server the device token once connected', async () => {
  await renderHook(() => usePushNotifications())
  await waitFor(() => expect(mockPush.register).toHaveBeenCalledWith('apns-token'))
  expect(mockRequest).toHaveBeenCalledTimes(1)
})

it('does not ask again after a refusal, nor register', async () => {
  mockPermission = { granted: false, canAskAgain: false }
  await renderHook(() => usePushNotifications())
  await act(async () => {})
  expect(mockRequest).not.toHaveBeenCalled()
  expect(mockToken).not.toHaveBeenCalled()
  expect(mockPush.register).not.toHaveBeenCalled()
})

it('registers nothing before the connection is up', async () => {
  mockPermission = { granted: true }
  mockState.status = 'connecting'
  await renderHook(() => usePushNotifications())
  await act(async () => {})
  expect(mockPush.register).not.toHaveBeenCalled()
})

it('tells the server when the app goes to the background and comes back', async () => {
  await renderHook(() => usePushNotifications())
  appStateListener!('background')
  appStateListener!('inactive')
  appStateListener!('active')
  expect(mockPush.background.mock.calls).toEqual([[true], [false]])
})

it('tells the server the app is in the background when it connects there, started by a call', async () => {
  const previous = AppState.currentState
  ;(AppState as { currentState: unknown }).currentState = 'background'
  try {
    await renderHook(() => usePushNotifications())
    expect(mockPush.background.mock.calls).toEqual([[true]])
  } finally {
    ;(AppState as { currentState: unknown }).currentState = previous
  }
})

it('opens the conversation of a tapped notification, once', async () => {
  mockResponse = { notification: { request: { identifier: 'n1', trigger: { type: 'push', payload: { ex: '{"conversationID":"si_1_2"}' } } } } }
  const { rerender } = await renderHook(() => usePushNotifications())
  await rerender({})
  expect(mockNavigate).toHaveBeenCalledTimes(1)
  expect(mockNavigate).toHaveBeenCalledWith({ pathname: '/chats/[id]', params: { id: 'si_1_2' } })
})

it('opens nothing for a call\'s notification', async () => {
  mockResponse = { notification: { request: { identifier: 'n2', trigger: { type: 'push', payload: { ex: '{"kind":"call"}' } } } } }
  await renderHook(() => usePushNotifications())
  expect(mockNavigate).not.toHaveBeenCalled()
})

it('keeps the icon at the unread count, and clears it with the notifications once signed out', async () => {
  const { rerender } = await renderHook(() => usePushNotifications())
  expect(mockSetBadge).toHaveBeenLastCalledWith(3)
  expect(mockPush.badge).toHaveBeenLastCalledWith(3)
  mockState = { session: undefined, status: 'signedOut', conversations: [] }
  await rerender({})
  expect(mockSetBadge).toHaveBeenLastCalledWith(0)
  expect(mockDismiss).toHaveBeenCalled()
  expect(mockPush.badge).toHaveBeenCalledTimes(1)
})

it('sets the icon again on the way back to the front, where notifications raised it', async () => {
  mockState.conversations = []
  await renderHook(() => usePushNotifications())
  expect(mockSetBadge).toHaveBeenLastCalledWith(0)
  mockSetBadge.mockClear()
  mockPush.badge.mockClear()
  appStateListener!('background')
  expect(mockSetBadge).not.toHaveBeenCalled()
  appStateListener!('active')
  expect(mockSetBadge).toHaveBeenCalledWith(0)
  expect(mockPush.badge).toHaveBeenCalledWith(0)
  expect(mockDismiss).toHaveBeenCalled()
})

it('leaves out the chat on screen, whose messages are read as they come', async () => {
  mockState.conversations = [{ conversationID: 'si_a', unreadCount: 1, recvMsgOpt: 0 }, { conversationID: 'si_b', unreadCount: 2, recvMsgOpt: 0 }]
  mockShown = 'si_a'
  await renderHook(() => usePushNotifications())
  expect(mockSetBadge).toHaveBeenLastCalledWith(2)
  expect(mockPush.badge).toHaveBeenLastCalledWith(2)
})

const callResponse = (actionIdentifier: string, kind = 'call') => ({
  actionIdentifier,
  notification: { request: { identifier: 'call:r1', trigger: { type: 'push', payload: { ex: `{"kind":"${kind}","room":"r1"}` } } } },
})

it('gives a ringing call\'s notification its 接听 and 拒接', async () => {
  await renderHook(() => usePushNotifications())
  expect(mockCategory).toHaveBeenCalledWith('XIM_CALL', [
    { identifier: 'accept', buttonTitle: 'call.accept', options: { opensAppToForeground: true } },
    { identifier: 'decline', buttonTitle: 'call.decline', options: { opensAppToForeground: false, isDestructive: true, isAuthenticationRequired: true } },
  ])
})

it('declines the call from 拒接 without waiting for it to be listed, once', async () => {
  mockResponse = callResponse('decline')
  const { rerender } = await renderHook(() => usePushNotifications())
  await rerender({})
  expect(mockCalls.decline.mock.calls).toEqual([['r1']])
  expect(mockDismissOne).toHaveBeenCalledWith('call:r1')
  expect(mockNavigate).not.toHaveBeenCalled()
})

it('answers the call from 接听 once it is listed here', async () => {
  jest.useFakeTimers()
  try {
    mockResponse = callResponse('accept')
    await renderHook(() => usePushNotifications())
    expect(mockCalls.recheck).toHaveBeenCalled()
    expect(mockCalls.accept).not.toHaveBeenCalled()
    mockCall = { room: 'other', phase: 'incoming' }
    mockCallListeners.forEach(listener => listener())
    expect(mockCalls.accept).not.toHaveBeenCalled()
    mockCall = { room: 'r1', phase: 'incoming' }
    mockCallListeners.forEach(listener => listener())
    mockCallListeners.forEach(listener => listener())
    expect(mockCalls.accept).toHaveBeenCalledTimes(1)
    expect(mockCallListeners.size).toBe(0)
  } finally {
    jest.useRealTimers()
  }
})

it('stops waiting to answer a call that is not listed in time', async () => {
  jest.useFakeTimers()
  try {
    mockResponse = callResponse('accept')
    await renderHook(() => usePushNotifications())
    jest.advanceTimersByTime(30000)
    expect(mockCallListeners.size).toBe(0)
  } finally {
    jest.useRealTimers()
  }
})

it('takes no action from a call that already stopped ringing', async () => {
  mockResponse = callResponse('decline', 'callEnded')
  await renderHook(() => usePushNotifications())
  expect(mockCalls.decline).not.toHaveBeenCalled()
})

it('clears the calls\' notifications on the way back to the front, and only those', async () => {
  mockPresented = [callResponse('').notification, { request: { identifier: 'm1', trigger: { type: 'push', payload: { ex: '{"conversationID":"si_1_2"}' } } } }]
  await renderHook(() => usePushNotifications())
  appStateListener!('active')
  await act(async () => {})
  expect(mockDismissOne.mock.calls).toEqual([['call:r1']])
})
