import React from 'react'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import AppUpgradePrompt from './AppUpgradePrompt'

type Prompt = { kind: 'none' } | { kind: 'optional' | 'forced', version: string, url: string, text: string }
let mockPrompt: Prompt = { kind: 'none' }
let mockLocked = false
const mockOpen = jest.fn<() => Promise<boolean>>()
const mockSkip = jest.fn()
jest.mock('../application/app-version', () => ({
  useUpgradePrompt: () => mockPrompt,
  openUpgrade: () => mockOpen(),
  skipUpgrade: () => mockSkip(),
}))
jest.mock('../application/app-lock', () => ({ useAppLock: () => ({ locked: mockLocked }) }))
jest.mock('../ui/preferences', () => ({ useProductLayout: () => ({ desktop: false, phonePreview: false }), useProductScheme: () => 'light', useLanguageChoice: () => 'zh' }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children, initialWindowMetrics: null, useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))

const release = { version: '1.2.0', url: 'https://apps.apple.com/app/id0', text: '修复了若干问题' }

beforeEach(() => {
  mockPrompt = { kind: 'optional', ...release }
  mockLocked = false
  mockOpen.mockReset().mockResolvedValue(true)
  mockSkip.mockReset()
})

it('offers an optional upgrade with its notes, and can be put off', async () => {
  const view = await render(<AppUpgradePrompt />)
  expect(view.getByText('发现新版本 1.2.0')).toBeTruthy()
  expect(view.getByText('修复了若干问题')).toBeTruthy()
  await fireEvent.press(view.getByText('以后再说'))
  expect(mockSkip).toHaveBeenCalledTimes(1)
  await fireEvent.press(view.getByText('更新'))
  expect(mockOpen).toHaveBeenCalledTimes(1)
})

it('a required upgrade cannot be put off', async () => {
  mockPrompt = { kind: 'forced', ...release }
  const view = await render(<AppUpgradePrompt />)
  expect(view.getByText('当前版本已停止支持，请更新后继续使用。')).toBeTruthy()
  expect(view.queryByText('以后再说')).toBeNull()
})

it('says so when the download page cannot be opened', async () => {
  mockOpen.mockResolvedValue(false)
  const view = await render(<AppUpgradePrompt />)
  await fireEvent.press(view.getByText('更新'))
  expect(await view.findByText('无法打开下载页面，请稍后重试')).toBeTruthy()
})

it('shows nothing without a newer build, and an optional one waits for the unlock', async () => {
  mockPrompt = { kind: 'none' }
  expect((await render(<AppUpgradePrompt />)).queryByText('更新')).toBeNull()
  mockPrompt = { kind: 'optional', ...release }
  mockLocked = true
  expect((await render(<AppUpgradePrompt />)).queryByText('更新')).toBeNull()
  mockPrompt = { kind: 'forced', ...release }
  expect((await render(<AppUpgradePrompt />)).getByText('更新')).toBeTruthy()
})
