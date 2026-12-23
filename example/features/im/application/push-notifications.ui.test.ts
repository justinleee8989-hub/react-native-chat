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
}))
jest.mock('expo-router', () => ({ useRouter: () => ({ navigate: mockNavigate }) }))
jest.mock('./store', () => ({
  pushNotifications: {
    register: async (token: string) => mockPush.register(token),
    background: async (background: boolean) => mockPush.background(background),
    badge: async (count: number) => mockPush.badge(count),
  },
  useShownConversationID: () => mockShown,
  useOpenIMSelector: (select: (state: any) => unknown) => select(mockState),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockResponse = null
  mockShown = ''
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
