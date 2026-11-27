import React from 'react'
import { Text } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { fireEvent, render } from '@testing-library/react-native'
import { markUpdateSeen, useUpdateDeferred } from '../application/update-notice'
import AppUpdateBanner from './AppUpdateBanner'

function Deferred () {
  return <Text>{useUpdateDeferred() ? 'dot' : 'no dot'}</Text>
}

let mockPending: 'restart' | 'reload' | null = 'restart'
let mockLocked = false
const mockRestart = jest.fn<() => Promise<void>>()
jest.mock('../application/app-update', () => ({
  usePendingUpdate: () => mockPending,
  applyUpdate: () => mockRestart(),
}))
jest.mock('../application/app-lock', () => ({ useAppLock: () => ({ locked: mockLocked }) }))
jest.mock('../ui/preferences', () => ({ useProductLayout: () => ({ desktop: false }), useProductScheme: () => 'light', useLanguageChoice: () => 'zh' }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))
jest.mock('react-native-reanimated', () => {
  const Native = require('react-native')
  return { __esModule: true, default: { View: Native.View }, FadeInUp: { duration: () => undefined }, FadeOutUp: { duration: () => undefined } }
})
jest.mock('../ui/TopLayer', () => ({ TopLayer: ({ children }: React.PropsWithChildren) => children }))

beforeEach(() => {
  mockPending = 'restart'
  mockLocked = false
  mockRestart.mockReset().mockResolvedValue(undefined)
  markUpdateSeen()
})

it('asks to restart for an urgent update, and restarts on the button', async () => {
  const view = await render(<AppUpdateBanner />)
  expect(view.getByText('已下载完成，点「更新」即可使用')).toBeTruthy()
  await fireEvent.press(view.getByText('更新'))
  expect(mockRestart).toHaveBeenCalledTimes(1)
})

it('goes away on Later, and shows nothing without an urgent update or while locked', async () => {
  const view = await render(<><AppUpdateBanner /><Deferred /></>)
  expect(view.getByText('no dot')).toBeTruthy()
  await fireEvent.press(view.getByText('稍后'))
  expect(view.queryByText('已下载完成，点「更新」即可使用')).toBeNull()
  expect(mockRestart).not.toHaveBeenCalled()
  // 我的 shows a dot pointing to the About page, where the update can still be applied.
  expect(view.getByText('dot')).toBeTruthy()

  mockPending = null
  expect((await render(<AppUpdateBanner />)).queryByText('已下载完成，点「更新」即可使用')).toBeNull()
  mockPending = 'restart'
  mockLocked = true
  expect((await render(<AppUpdateBanner />)).queryByText('已下载完成，点「更新」即可使用')).toBeNull()
})

it('asks a browser tab with an old build to reload', async () => {
  mockPending = 'reload'
  const view = await render(<AppUpdateBanner />)
  expect(view.getByText('刷新页面以使用新版本')).toBeTruthy()
  await fireEvent.press(view.getByText('刷新'))
  expect(mockRestart).toHaveBeenCalledTimes(1)
})
