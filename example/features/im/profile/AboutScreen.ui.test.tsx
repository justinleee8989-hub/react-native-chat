import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { deferUpdate, useUpdateDeferred } from '../application/update-notice'
import type { UpdateRowStatus } from '../domain/app-update'
import AboutScreen from './AboutScreen'

let mockRow: UpdateRowStatus | null = 'idle'
let mockPending: 'restart' | 'reload' | null = null
const mockApply = jest.fn<() => Promise<void>>()
const mockCheck = jest.fn<() => Promise<void>>()
jest.mock('../application/app-update', () => ({
  runningCode: () => ({ updateID: null }),
  useUpdateStatus: () => mockRow,
  usePendingUpdate: () => mockPending,
  applyUpdate: () => mockApply(),
  checkForUpdate: () => mockCheck(),
}))
jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '1.0.0' } } }))
jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('../ui/preferences', () => ({ useProductLayout: () => ({ desktop: false }), useProductScheme: () => 'light', useLanguageChoice: () => 'zh' }))
jest.mock('../ui/ProductPage', () => {
  const { View } = require('react-native')
  return {
    ProductPage: ({ children }: React.PropsWithChildren) => <View>{children}</View>,
    ProductInset: ({ children }: React.PropsWithChildren) => <View>{children}</View>,
  }
})
jest.mock('../ui/ProductIcon', () => ({ ProductIcon: () => null }))
jest.mock('../auth/AuthForm/Mascot', () => ({ AuthMascot: () => null }))

beforeEach(() => {
  mockRow = 'idle'
  mockPending = null
  mockApply.mockReset().mockResolvedValue(undefined)
  mockCheck.mockReset().mockResolvedValue(undefined)
})

it('applies an update that is ready, also one put off with Later', async () => {
  mockRow = 'ready'
  const view = await render(<AboutScreen />)
  expect(view.getByText('新版本已就绪')).toBeTruthy()
  await fireEvent.press(view.getByText('更新'))
  expect(mockApply).toHaveBeenCalledTimes(1)
})

it('says so in the row when applying fails', async () => {
  mockRow = 'ready'
  mockApply.mockRejectedValue(new Error('gone'))
  const view = await render(<AboutScreen />)
  await fireEvent.press(view.getByText('更新'))
  expect(await view.findByText('更新失败，请稍后重试')).toBeTruthy()
})

it('checks by hand, and shows what the check found', async () => {
  const view = await render(<AboutScreen />)
  await fireEvent.press(view.getByText('检查更新'))
  expect(mockCheck).toHaveBeenCalledTimes(1)

  mockRow = 'latest'
  await view.rerender(<AboutScreen />)
  expect(view.getByText('已是最新版本')).toBeTruthy()
  mockRow = 'failed'
  await view.rerender(<AboutScreen />)
  expect(view.getByText('检查失败，请稍后重试')).toBeTruthy()
})

it('does not check again while a check or download runs', async () => {
  mockRow = 'downloading'
  const view = await render(<AboutScreen />)
  await fireEvent.press(view.getByText('正在下载…'))
  expect(mockCheck).not.toHaveBeenCalled()
})

it('has no row where the app cannot update itself', async () => {
  mockRow = null
  const view = await render(<AboutScreen />)
  expect(view.queryByText('检查更新')).toBeNull()
  expect(view.getByText('用户协议')).toBeTruthy()
})

it('a browser tab reloads instead', async () => {
  mockRow = 'ready'
  mockPending = 'reload'
  const view = await render(<AboutScreen />)
  await fireEvent.press(view.getByText('刷新'))
  expect(mockApply).toHaveBeenCalledTimes(1)
})

it('opening it clears the dot on 我的', async () => {
  const { Text } = require('react-native')
  function Dot () {
    return <Text>{useUpdateDeferred() ? 'dot' : 'no dot'}</Text>
  }
  deferUpdate()
  const view = await render(<><Dot /><AboutScreen /></>)
  expect(view.getByText('no dot')).toBeTruthy()
  // Put off while the page is open (the desktop keeps it beside the chats): no dot either.
  await act(() => deferUpdate())
  expect(view.getByText('no dot')).toBeTruthy()
})
