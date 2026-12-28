import React from 'react'
import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { calls } from '../application/store'
import { ProductError } from '../shared/product-error'
import { showProductToast } from '../shared/ProductToast'
import { callPage } from './call-page'
import CallOverlay from './CallOverlay'
const mockSnapshot: { active: undefined, notice: string, error: unknown } = { active: undefined, notice: 'call.canceled', error: '' }
// Back puts the app away only where put-away.android.ts says so; elsewhere it is undefined.
let mockPutAway: (() => void) | undefined
jest.mock('./put-away', () => ({
  get putAwayCall () {
    return mockPutAway
  },
}))
jest.mock('../application/store', () => ({ calls: { snapshot: () => mockSnapshot, subscribe: () => () => {}, tick: () => {}, recheck: () => {}, finish: jest.fn(() => Promise.resolve()), accept: jest.fn(() => Promise.resolve()), setMediaPreference: jest.fn(), dismiss: () => {} }, useOpenIM: () => ({ session: { userID: 'me' }, conversations: [{ conversationID: 'c', userID: 'peer', showName: '真实联系人' }] }) }))
// The way pages are opened from the list, which first drops the chat the list laid out off-screen.
const mockOpenPage = jest.fn()
jest.mock('../navigation/DesktopNavigation', () => ({ useMasterNavigation: () => mockOpenPage }))
jest.mock('../shared/ProductToast', () => ({ showProductToast: jest.fn() }))
jest.mock('./useRingtone', () => ({ useRingtone: () => () => {} }))
const mockKeepAlive = jest.fn()
jest.mock('./useCallKeepAlive', () => ({ useCallKeepAlive: (call: unknown) => mockKeepAlive(call) }))
const mockNotificationPermission = jest.fn()
jest.mock('./notification-permission', () => ({ useNotificationPermission: (signedIn: boolean) => mockNotificationPermission(signedIn) }))
// What the last press failed with, as useTask keeps it until the next press.
let mockTaskError = ''
jest.mock('../shared/useTask', () => ({ useTask: () => ({ run: (action: (...args: any[]) => unknown) => action(...(action.length ? [() => true] : [])), error: mockTaskError, busy: false }) }))
let mockRequestClose: (() => void) | undefined
jest.mock('../ui/ProductModal', () => ({ ProductDarkModal: ({ visible, children, onRequestClose }: { visible: boolean, children: React.ReactNode, onRequestClose: () => void }) => {
  mockRequestClose = onRequestClose
  return visible ? children : null
}, ProductOverlayFrame: ({ children }: { children: React.ReactNode }) => children }))
jest.mock('./CallPresentation', () => ({ CallPresentation: ({ name, status, error, children }: { name: string, status: string, error?: string, children: React.ReactNode }) => {
  const { Text, View } = require('react-native'); return <View><Text>{name}</Text><Text>{status}</Text>{!!error && <Text>{error}</Text>}{children}</View>
}, CallControl: ({ label, onPress, disabled }: { label: string, onPress: () => void, disabled?: boolean }) => {
  const { Pressable, Text } = require('react-native'); return <Pressable accessibilityRole='button' accessibilityLabel={label} disabled={disabled} onPress={onPress}><Text>{label}</Text></Pressable>
}, CallMediaRow: () => null }))
it('returns directly to chat after a normal call cancellation', async () => {
  const view = await render(<CallOverlay />)
  expect(view.queryByText('知道了')).toBeNull()
})
it('keeps an actionable acknowledgement for real call errors', async () => {
  mockSnapshot.error = new ProductError('call.recordFailed')
  const view = await render(<CallOverlay />)
  expect(view.getByText('知道了')).toBeTruthy()
  mockSnapshot.error = ''
})

beforeEach(() => {
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: () => {} })
  mockSnapshot.active = undefined
  mockSnapshot.notice = 'call.canceled'
  mockSnapshot.error = ''
  mockTaskError = ''
  jest.mocked(calls.accept).mockClear()
  jest.mocked(calls.finish).mockClear()
})
it('leaves a dropped call to its own page, which says so and closes', async () => {
  jest.mocked(showProductToast).mockClear()
  jest.useFakeTimers()
  const close = callPage.open()
  try {
    mockSnapshot.notice = 'call.droppedEnded'
    const view = await render(<CallOverlay />)
    expect(view.queryByText('知道了')).toBeNull()
    expect(showProductToast).not.toHaveBeenCalled()
  } finally {
    close()
    // The page counts as closing for a moment after it closes.
    jest.advanceTimersByTime(1000)
    jest.useRealTimers()
    mockSnapshot.notice = 'call.canceled'
  }
})
it('says a dropped call in a toast when no call page is open, with nothing to acknowledge', async () => {
  jest.mocked(showProductToast).mockClear()
  mockSnapshot.notice = 'call.droppedEnded'
  const view = await render(<CallOverlay />)
  expect(view.queryByText('知道了')).toBeNull()
  expect(showProductToast).toHaveBeenCalledWith('连接中断，通话已结束')
  mockSnapshot.notice = 'call.canceled'
})

const mockCall = (phase: 'incoming' | 'outgoing' | 'connected') => ({
  room: 'imcall-room-1',
  expires: Date.now() + 30_000,
  kind: 'invite' as const,
  peer: 'peer',
  name: '真实联系人',
  phase,
  media: { microphone: true, camera: false, speaker: true },
})

it('routes incoming accept and decline buttons to answering and finishing the call', async () => {
  mockSnapshot.active = mockCall('incoming') as any
  const view = await render(<CallOverlay />)
  expect(view.getByText('邀请你进行音视频通话')).toBeTruthy()
  await fireEvent.press(view.getByRole('button', { name: '接听' }))
  expect(calls.accept).toHaveBeenCalledTimes(1)
  await fireEvent.press(view.getByRole('button', { name: '拒接' }))
  expect(calls.finish).toHaveBeenCalledTimes(1)
})

it('opens the call page as pages from the list open, once, when the call connects', async () => {
  jest.useFakeTimers()
  try {
    mockOpenPage.mockClear()
    mockSnapshot.active = mockCall('connected') as any
    const view = await render(<CallOverlay />)
    await view.rerender(<CallOverlay />)
    expect(mockOpenPage).toHaveBeenCalledTimes(1)
    expect(mockOpenPage).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/chats/call', params: expect.objectContaining({ room: 'imcall-room-1', managed: '1' }) }))
    await view.unmount()
  } finally {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
    mockSnapshot.active = undefined
  }
})

it('waits on iOS until the call page has closed, so it never opens over it', async () => {
  jest.useFakeTimers()
  try {
    mockSnapshot.active = mockCall('incoming') as any
    const close = callPage.open()
    const view = await render(<CallOverlay />)
    expect(view.queryByText('邀请你进行音视频通话')).toBeNull()
    close()
    await act(async () => jest.advanceTimersByTime(500))
    expect(view.queryByText('邀请你进行音视频通话')).toBeNull()
    await act(async () => jest.advanceTimersByTime(100))
    expect(view.getByText('邀请你进行音视频通话')).toBeTruthy()
  } finally {
    jest.useRealTimers()
  }
})

it('routes an outgoing cancel button to finishing the call', async () => {
  mockSnapshot.active = mockCall('outgoing') as any
  const view = await render(<CallOverlay />)
  expect(view.getByText('正在呼叫…')).toBeTruthy()
  await fireEvent.press(view.getByRole('button', { name: '取消' }))
  expect(calls.finish).toHaveBeenCalledTimes(1)
})

it('keeps a call going while the app is in the background', async () => {
  let changed: (status: string) => void = () => {}
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_: string, listener: (status: string) => void) => {
    changed = listener; return { remove: () => {} }
  }) as typeof AppState.addEventListener)
  mockSnapshot.active = mockCall('outgoing') as any
  const view = await render(<CallOverlay />)
  changed('background')
  changed('active')
  expect(calls.finish).not.toHaveBeenCalled()
  expect(view.getByText('正在呼叫…')).toBeTruthy()
})

it('on Android, puts the app away on Back while a call rings, never ending the call', async () => {
  mockPutAway = jest.fn()
  try {
    for (const phase of ['incoming', 'outgoing'] as const) {
      mockSnapshot.active = mockCall(phase) as any
      await render(<CallOverlay />)
      await act(() => mockRequestClose!())
    }
    expect(mockPutAway).toHaveBeenCalledTimes(2)
    expect(calls.finish).not.toHaveBeenCalled()
  } finally {
    mockPutAway = undefined
  }
})

it('keeps the app running from when a call is placed, not while one only rings here', async () => {
  mockSnapshot.active = mockCall('incoming') as any
  await render(<CallOverlay />)
  expect(mockKeepAlive).toHaveBeenLastCalledWith(undefined)
  mockSnapshot.active = mockCall('outgoing') as any
  await render(<CallOverlay />)
  expect(mockKeepAlive).toHaveBeenLastCalledWith({ title: '真实联系人', microphone: true, camera: false })
})

it('says a failed press only under the call it was for, not under the next call', async () => {
  mockSnapshot.active = mockCall('incoming') as any
  const view = await render(<CallOverlay />)
  await fireEvent.press(view.getByRole('button', { name: '接听' }))
  mockTaskError = '连接暂时失败，请检查网络后重试'
  await view.rerender(<CallOverlay />)
  expect(view.getByText(mockTaskError)).toBeTruthy()
  // The answer failed and that call ended; the next call is placed here, nobody has answered yet.
  mockSnapshot.active = { ...mockCall('outgoing'), room: 'imcall-room-2' } as any
  await view.rerender(<CallOverlay />)
  expect(view.getByText('正在呼叫…')).toBeTruthy()
  expect(view.queryByText(mockTaskError)).toBeNull()
})

it('asks for notifications once signed in, not when a call is placed', async () => {
  await render(<CallOverlay />)
  expect(mockNotificationPermission).toHaveBeenLastCalledWith(true)
})
