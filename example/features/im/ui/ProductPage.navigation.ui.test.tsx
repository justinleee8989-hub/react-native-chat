import React from 'react'
import { StyleSheet, Text } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import type { ConnectionStatus } from '../application/connection-status'
import { DetailPaneContext } from '../navigation/detail-pane'
import { ProductIconButton, ProductPage } from './ProductPage'

let mockDesktop = true
let mockCanGoBack = false
let mockRouterCanGoBack = true
const mockBack = jest.fn()
const mockReplace = jest.fn()
jest.mock('react-native-safe-area-context', () => ({ ...jest.requireActual<object>('react-native-safe-area-context'), useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))
jest.mock('../navigation/DesktopNavigation', () => ({ useDesktopNavigation: () => ({ canGoBackInSection: mockCanGoBack }) }))
jest.mock('./preferences', () => ({ useLanguageChoice: () => 'auto', useProductLayout: () => ({ desktop: mockDesktop }) }))
jest.mock('./theme', () => ({ useProductTheme: () => ({ page: 'white', bg: 'grey' }) }))
jest.mock('../shared/ProductToast', () => ({ ProductToast: () => null }))
jest.mock('./primitives', () => {
  const { Pressable, Text, View } = jest.requireActual<typeof import('react-native')>('react-native')
  return { ProductHeader: ({ title, subtitle, onBack, right }: { title: string, subtitle?: string, onBack?: () => void, right?: React.ReactNode }) => <View><Text>{title}</Text>{subtitle && <Text>{subtitle}</Text>}{onBack && <Pressable accessibilityLabel='返回' onPress={onBack} />}{right}</View> }
})
jest.mock('expo-router', () => ({ useFocusEffect: () => {}, useNavigationContainerRef: () => ({ isReady: () => false }), useRouter: () => ({ canGoBack: () => mockRouterCanGoBack, back: mockBack, replace: mockReplace }) }))

it.each([
  [true, false, false],
  [true, true, true],
  [false, false, true],
])('shows the default back control for desktop=%s deeper=%s: %s', async (desktop, deeper, visible) => {
  mockDesktop = desktop
  mockCanGoBack = deeper
  const view = await render(<ProductPage title='资料' busy={false} error='' />)
  const back = view.queryByLabelText('返回')
  expect(!!back).toBe(visible)
  if (back) {
    await fireEvent.press(back)
    expect(mockBack).toHaveBeenCalledTimes(1)
  }
})

// The chat's info as a panel beside the chat on a desktop: it closes, it does not go back.
it('shows a close button in place of back for a panel', async () => {
  mockDesktop = true
  mockCanGoBack = true
  const onClose = jest.fn()
  const view = await render(<ProductPage title='聊天信息' busy={false} error='' onClose={onClose} />)
  expect(view.queryByLabelText('返回')).toBeNull()
  await fireEvent.press(view.getByLabelText('关闭'))
  expect(onClose).toHaveBeenCalledTimes(1)
})

// 已归档、新的朋友、群聊 opened beside the list on a desktop were white, every other page there grey.
it.each([
  [false, 'white'],
  [true, 'grey'],
])('draws a white list page white unless it is in the detail pane (%s): %s', async (inDetailPane, color) => {
  const view = await render(
    <DetailPaneContext value={inDetailPane}>
      <ProductPage title='群聊' white busy={false} error='' />
    </DetailPaneContext>
  )
  expect(view.root).toHaveStyle({ backgroundColor: color })
})

it('keeps a long service error accessible while the page is busy', async () => {
  const error = '服务暂时不可用，请检查网络后重试。'.repeat(120)
  const view = await render(<ProductPage title='成员管理' busy error={error}><Text>成员列表</Text></ProductPage>)
  expect(view.getByLabelText('正在处理')).toBeTruthy()
  expect(view.getByRole('alert').props.children).toBe(error)
  expect(view.getByText('成员列表')).toBeTruthy()
})

it('keeps an explicit back control on desktop root pages and falls back to its route', async () => {
  mockDesktop = true
  mockCanGoBack = false
  mockRouterCanGoBack = false
  const view = await render(<ProductPage title='发起聊天' busy={false} error='' alwaysShowBack backHref='/(tabs)/chats' />)
  await fireEvent.press(view.getByLabelText('返回'))
  expect(mockReplace).toHaveBeenCalledWith('/(tabs)/chats')
})


it('shows a content skeleton before first data and keeps the page title', async () => {
  const view = await render(<ProductPage title='通讯录' busy={false} error='' initialLoading skeleton='list'><Text>还没有好友</Text></ProductPage>)
  expect(view.getByText('通讯录')).toBeTruthy()
  expect(view.getByLabelText('正在加载内容')).toBeTruthy()
  expect(view.queryByText('还没有好友')).toBeNull()
})

it('shows a retry instead of skeleton or false empty content after initial failure', async () => {
  const retry = jest.fn()
  const view = await render(<ProductPage title='群聊' busy={false} error='连接失败' initialLoading onRetry={retry}><Text>还没有群聊</Text></ProductPage>)
  expect(view.queryByLabelText('正在加载内容')).toBeNull()
  expect(view.queryByText('还没有群聊')).toBeNull()
  await fireEvent.press(view.getByRole('button', { name: '重新加载' }))
  expect(retry).toHaveBeenCalledTimes(1)
})

it('preserves loaded content during background refresh', async () => {
  const view = await render(<ProductPage title='我的' busy error='' initialLoading={false}><Text>已有资料</Text></ProductPage>)
  expect(view.getByText('已有资料')).toBeTruthy()
  expect(view.queryByLabelText('正在加载内容')).toBeNull()
})

it('draws the page itself while loading, with no spinner pushing it down', async () => {
  const view = await render(<ProductPage title='我的' busy error='' loading><Text>消息通知</Text></ProductPage>)
  expect(view.getByText('消息通知')).toBeTruthy()
  expect(view.queryByLabelText('正在处理')).toBeNull()
  expect(view.queryByLabelText('正在加载内容')).toBeNull()
})

it('offers a retry when the first load of a self-drawn page fails', async () => {
  const retry = jest.fn()
  const view = await render(<ProductPage title='我的' busy={false} error='连接失败' loading onRetry={retry}><Text>消息通知</Text></ProductPage>)
  await fireEvent.press(view.getByRole('button', { name: '重新加载' }))
  expect(retry).toHaveBeenCalledTimes(1)
})

it('floats the refresh spinner over the content instead of taking space above it', async () => {
  const view = await render(<ProductPage title='我的' busy error=''><Text>已有资料</Text></ProductPage>)
  expect(StyleSheet.flatten(view.getByLabelText('正在处理').props.style)).toMatchObject({ position: 'absolute' })
})

it('floats no spinner over the content for a quiet refresh, which is still busy', async () => {
  const retry = jest.fn()
  const view = await render(<ProductPage title='通话' busy spinning={false} error='' onRetry={retry}><Text>通话记录</Text></ProductPage>)
  expect(view.getByText('通话记录')).toBeTruthy()
  expect(view.queryByLabelText('正在处理')).toBeNull()
})

it('says only 未连接 in its header while the server cannot be reached, and loads again once it can', async () => {
  const { provideConnectionStatus } = jest.requireActual<typeof import('../application/connection-status')>('../application/connection-status')
  let status: ConnectionStatus = 'offline'
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  provideConnectionStatus({ subscribe, status: () => status })
  const retry = jest.fn()
  try {
    const view = await render(<ProductPage title='通讯录' busy={false} error='操作失败，请稍后重试' loading onRetry={retry} />)
    expect(view.getByText('未连接')).toBeTruthy()
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.queryByText('重新加载')).toBeNull()
    expect(retry).not.toHaveBeenCalled()
    status = 'connected'
    await act(async () => listeners.forEach(listener => listener()))
    expect(retry).toHaveBeenCalledTimes(1)
    expect(view.queryByText('未连接')).toBeNull()
    expect(view.getByRole('alert').props.children).toBe('操作失败，请稍后重试')
  } finally {
    provideConnectionStatus({ subscribe: () => () => {}, status: () => 'signedOut' })
  }
})

it('still says what the user did and failed while the server cannot be reached', async () => {
  const { provideConnectionStatus } = jest.requireActual<typeof import('../application/connection-status')>('../application/connection-status')
  provideConnectionStatus({ subscribe: () => () => {}, status: () => 'offline' })
  const retry = jest.fn()
  try {
    const view = await render(<ProductPage title='通讯录' busy={false} error='网络异常，无法连接服务器' onRetry={retry}><Text>好友</Text></ProductPage>)
    expect(view.getByText('未连接')).toBeTruthy()
    expect(view.getByRole('alert').props.children).toBe('网络异常，无法连接服务器')
    expect(view.getByText('好友')).toBeTruthy()
    await view.rerender(<ProductPage title='通讯录' busy={false} error='网络异常，无法连接服务器' backgroundError onRetry={retry}><Text>好友</Text></ProductPage>)
    expect(view.queryByRole('alert')).toBeNull()
  } finally {
    provideConnectionStatus({ subscribe: () => () => {}, status: () => 'signedOut' })
  }
})

it('turns an icon button into a waiting spinner while busy, and leaves it as it was otherwise', async () => {
  const press = jest.fn()
  const view = await render(<ProductIconButton name='retry' label='刷新' onPress={press} />)
  await fireEvent.press(view.getByRole('button', { name: '刷新' }))
  expect(press).toHaveBeenCalledTimes(1)
  await view.rerender(<ProductIconButton name='retry' label='刷新' busy onPress={press} />)
  const button = view.getByRole('button', { name: '刷新' })
  expect(button.props.accessibilityState).toEqual(expect.objectContaining({ busy: true, disabled: true }))
  await fireEvent.press(button)
  expect(press).toHaveBeenCalledTimes(1)
})

it('keeps the spinner up for 0.6s even when the reload answers at once', async () => {
  jest.useFakeTimers()
  try {
    const view = await render(<ProductIconButton name='retry' label='刷新' busy onPress={() => {}} />)
    await view.rerender(<ProductIconButton name='retry' label='刷新' busy={false} onPress={() => {}} />)
    const state = () => view.getByRole('button', { name: '刷新' }).props.accessibilityState
    expect(state()).toEqual(expect.objectContaining({ busy: true }))
    await act(async () => {
      jest.advanceTimersByTime(400)
    })
    expect(state()).toEqual(expect.objectContaining({ busy: true }))
    await act(async () => {
      jest.advanceTimersByTime(250)
    })
    expect(state()).toEqual(expect.objectContaining({ busy: false }))
  } finally {
    jest.useRealTimers()
  }
})

it('keeps the skeleton up when the first load fails while the server cannot be reached', async () => {
  const { provideConnectionStatus } = jest.requireActual<typeof import('../application/connection-status')>('../application/connection-status')
  provideConnectionStatus({ subscribe: () => () => {}, status: () => 'offline' })
  try {
    const view = await render(<ProductPage title='群聊' busy={false} error='操作失败，请稍后重试' initialLoading onRetry={() => {}}><Text>还没有群聊</Text></ProductPage>)
    expect(view.getByLabelText('正在加载内容')).toBeTruthy()
    expect(view.queryByRole('alert')).toBeNull()
    expect(view.queryByText('还没有群聊')).toBeNull()
  } finally {
    provideConnectionStatus({ subscribe: () => () => {}, status: () => 'signedOut' })
  }
})

it('does not say a load of its own that failed while still connecting, and loads again once connected', async () => {
  const { provideConnectionStatus } = jest.requireActual<typeof import('../application/connection-status')>('../application/connection-status')
  let status: ConnectionStatus = 'connecting'
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  provideConnectionStatus({ subscribe, status: () => status })
  const retry = jest.fn()
  try {
    const view = await render(<ProductPage title='通讯录' busy={false} error='连接暂时失败，请检查网络后重试' backgroundError onRetry={retry}><Text>好友</Text></ProductPage>)
    // Connecting is not yet unreachable: the header keeps its own words, and the failure waits.
    expect(view.queryByText('未连接')).toBeNull()
    expect(view.queryByRole('alert')).toBeNull()
    status = 'offline'
    await act(async () => listeners.forEach(listener => listener()))
    expect(view.queryByRole('alert')).toBeNull()
    expect(retry).not.toHaveBeenCalled()
    status = 'connected'
    await act(async () => listeners.forEach(listener => listener()))
    expect(retry).toHaveBeenCalledTimes(1)
  } finally {
    provideConnectionStatus({ subscribe: () => () => {}, status: () => 'signedOut' })
  }
})

it('still says what the user did and failed while connecting', async () => {
  const { provideConnectionStatus } = jest.requireActual<typeof import('../application/connection-status')>('../application/connection-status')
  provideConnectionStatus({ subscribe: () => () => {}, status: () => 'connecting' })
  try {
    const view = await render(<ProductPage title='通讯录' busy={false} error='连接暂时失败，请检查网络后重试' onRetry={() => {}}><Text>好友</Text></ProductPage>)
    expect(view.getByRole('alert').props.children).toBe('连接暂时失败，请检查网络后重试')
  } finally {
    provideConnectionStatus({ subscribe: () => () => {}, status: () => 'signedOut' })
  }
})
