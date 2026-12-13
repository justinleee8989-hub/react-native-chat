import React from 'react'
import { BackHandler } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { callAuthority } from './authority-api'
import CallHistoryScreen from './CallHistoryScreen'

const mockRecord = {
  room: 'imcall-room-1',
  caller: 'me',
  groupID: 'group-1',
  status: 'missed',
  created: 1_700_000_000_000,
  ended: 1_700_000_001_000,
  expires: 1_700_000_030_000,
  members: {},
}
// Each test signs in afresh, so the list remembered for an account never leaks between tests.
let mockAccount = 0
const mockRuns: ({ quiet?: boolean } | undefined)[] = []
const mockRun = async (callback: (current: () => boolean) => unknown, options?: { quiet?: boolean }) => {
  mockRuns.push(options)
  try {
    await callback(() => true)
    mockTask.hasSucceeded = true
  } catch {}
}
const mockFocusCallbacks: (() => void)[] = []

const mockServiceAnswered = jest.fn()
jest.mock('../application/store', () => ({
  calls: { serviceAnswered: () => mockServiceAnswered() },
  openConversation: jest.fn(),
  useOpenIM: () => ({
    session: { userID: 'me', imToken: `token-${mockAccount}` },
    config: { chat: 'https://chat.example' },
    conversations: [{ conversationID: 'group-conversation', groupID: 'group-1', showName: 'QA 群' }],
  }),
}))
jest.mock('expo-router', () => ({
  useFocusEffect: (callback: () => void) => {
    mockFocusCallbacks.push(callback)
  },
}))
jest.mock('../auth/LoginScreen', () => ({ __esModule: true, default: () => null }))
jest.mock('../groups/group-ui', () => ({
  HeaderAction: ({ title, onPress }: { title: string, onPress?: () => void }) => {
    const Native = require('react-native')
    return <Native.Text onPress={onPress}>{title}</Native.Text>
  },
  ProductHint: ({ children }: { children: React.ReactNode }) => {
    const Native = require('react-native')
    return <Native.Text>{children}</Native.Text>
  },
}))
let mockTask = { busy: false, error: '', hasSucceeded: false }
jest.mock('../shared/useTask', () => ({ useTask: () => ({ ...mockTask, run: mockRun }) }))
jest.mock('../ui/primitives', () => {
  const Native = require('react-native')
  return { ProductAvatar: (props: { group?: boolean, size: number }) => <Native.View testID='call-history-avatar' {...props} /> }
})
jest.mock('../ui/ProductPage', () => ({
  ProductPage: ({ children, title, right, root, initialLoading, onRefresh, onRetry }: { children: React.ReactNode, title: string, right?: React.ReactNode, root?: boolean, initialLoading?: boolean, onRefresh?: () => void, onRetry?: () => void }) => {
    const Native = require('react-native')
    return <Native.View><Native.Text>{title}</Native.Text>{root && <Native.Text>root</Native.Text>}{onRetry && <Native.Pressable accessibilityLabel='重新加载' onPress={onRetry} />}{right}{onRefresh && <Native.Pressable accessibilityLabel='下拉刷新' onPress={onRefresh} />}{initialLoading ? <Native.Text>skeleton</Native.Text> : children}</Native.View>
  },
  ProductEmpty: ({ title, subtitle }: { title: string, subtitle?: string }) => {
    const Native = require('react-native')
    return <Native.Text>{title}{subtitle}</Native.Text>
  },
}))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ text: '#111', text2: '#555', text3: '#777', danger: '#f00', line: '#ddd' }) }))
jest.mock('./authority-api', () => ({ __esModule: true, callAuthority: jest.fn(async () => [mockRecord]) }))
jest.mock('./CallControls', () => ({ startConversationCall: jest.fn() }))

async function focusHistory () {
  const focus = mockFocusCallbacks.at(-1)
  if (focus)
    await act(async () => {
      focus()
      await Promise.resolve()
    })
}

beforeEach(() => {
  mockFocusCallbacks.length = 0
  mockRuns.length = 0
  mockTask = { busy: false, error: '', hasSucceeded: false }
  mockAccount++
  mockServiceAnswered.mockClear()
  jest.mocked(callAuthority).mockImplementation(async () => [mockRecord])
})

it('matches group call history avatar and row text hierarchy', async () => {
  const view = await render(<CallHistoryScreen />)
  await focusHistory()
  await waitFor(() => expect(view.getByText('QA 群')).toBeTruthy())

  const avatar = view.getByTestId('call-history-avatar')
  expect(avatar.props.group).toBe(true)
  expect(avatar.props.size).toBe(44)
  expect(view.getByText('QA 群').props.style).toEqual(expect.objectContaining({ fontWeight: '600', lineHeight: 22 }))
  expect(view.getByText('群通话 · 未接通话').props.style).toEqual(expect.objectContaining({ lineHeight: 18 }))
})

it('refreshes call history when the page regains focus', async () => {
  await render(<CallHistoryScreen />)
  await focusHistory()
  await waitFor(() => expect(callAuthority).toHaveBeenCalledTimes(1))

  await focusHistory()
  await waitFor(() => expect(callAuthority).toHaveBeenCalledTimes(2))
})

it('refreshes quietly on a visit, and shows the spinner when asked to reload', async () => {
  const view = await render(<CallHistoryScreen />)
  await focusHistory()
  await waitFor(() => expect(mockRuns).toEqual([{ quiet: true }]))
  await fireEvent.press(view.getByLabelText('重新加载'))
  await waitFor(() => expect(mockRuns).toEqual([{ quiet: true }, { quiet: false }]))
})

it('is the root page of the 通话 section', async () => {
  const view = await render(<CallHistoryScreen />)
  expect(view.getByText('通话')).toBeTruthy()
  expect(view.getByText('root')).toBeTruthy()
})

it('draws the list skeleton, not the empty state, until the first answer', async () => {
  const view = await render(<CallHistoryScreen />)
  expect(view.getByText('skeleton')).toBeTruthy()
  expect(view.queryByText('暂无通话记录')).toBeNull()
})

it('says the call service is off, and asks once per visit', async () => {
  const { CallServiceUnavailableError } = jest.requireActual<typeof import('./errors')>('./errors')
  jest.mocked(callAuthority).mockImplementation(async () => {
    throw new CallServiceUnavailableError()
  })
  const view = await render(<CallHistoryScreen />)
  await focusHistory()
  await waitFor(() => expect(view.getByText(/通话服务未启用/)).toBeTruthy())
  expect(view.queryByText('skeleton')).toBeNull()
  expect(callAuthority).toHaveBeenCalledTimes(1)
  await focusHistory()
  expect(callAuthority).toHaveBeenCalledTimes(2)
  expect(mockServiceAnswered).not.toHaveBeenCalled()
})

it('shows at once that the call service is off on the next visit, rechecks, and recovers', async () => {
  const { CallServiceUnavailableError } = jest.requireActual<typeof import('./errors')>('./errors')
  jest.mocked(callAuthority).mockImplementation(async () => {
    throw new CallServiceUnavailableError()
  })
  const again = await render(<CallHistoryScreen key='first' />)
  await focusHistory()
  await waitFor(() => expect(again.getByText(/通话服务未启用/)).toBeTruthy())
  mockFocusCallbacks.length = 0
  // The service has been turned on in between. A new key mounts the page again (a new visit),
  // without unmounting by hand, which left the renderer empty for the following tests.
  jest.mocked(callAuthority).mockImplementation(async () => [mockRecord])
  await again.rerender(<CallHistoryScreen key='again' />)
  expect(again.getByText(/通话服务未启用/)).toBeTruthy()
  expect(again.queryByText('skeleton')).toBeNull()
  await focusHistory()
  expect(callAuthority).toHaveBeenCalledTimes(2)
  await waitFor(() => expect(again.getByText('QA 群')).toBeTruthy())
  expect(again.queryByText(/通话服务未启用/)).toBeNull()
  // The overlay watches for incoming calls again.
  expect(mockServiceAnswered).toHaveBeenCalledTimes(1)
})

it('refreshes by pulling the list, with no 刷新 button in the header', async () => {
  const view = await render(<CallHistoryScreen />)
  await focusHistory()
  await waitFor(() => expect(callAuthority).toHaveBeenCalledTimes(1))
  expect(view.queryByText('刷新')).toBeNull()
  await act(async () => {
    await fireEvent.press(view.getByLabelText('下拉刷新'))
  })
  await waitFor(() => expect(callAuthority).toHaveBeenCalledTimes(2))
})

it('leaves the edit mode on Android\'s back key before leaving the tab', async () => {
  const listeners: (() => boolean)[] = []
  const add = jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_, listener) => {
    listeners.push(listener as () => boolean)
    return { remove: () => listeners.splice(listeners.indexOf(listener as () => boolean), 1) }
  })
  const view = await render(<CallHistoryScreen />)
  await focusHistory()
  await waitFor(() => expect(view.getByText('编辑')).toBeTruthy())
  await fireEvent.press(view.getByText('编辑'))
  expect(view.getByText('完成')).toBeTruthy()
  // The back-key effect is the one before the visit's reload.
  await act(async () => {
    mockFocusCallbacks.at(-2)?.()
  })
  let handled = false
  await act(async () => {
    handled = listeners.at(-1)?.() ?? false
  })
  expect(handled).toBe(true)
  expect(view.getByText('编辑')).toBeTruthy()
  add.mockRestore()
})
