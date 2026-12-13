import React from 'react'
import { afterEach, beforeEach, expect, it, jest } from '@jest/globals'
import { act, fireEvent, render } from '@testing-library/react-native'
import { StartupScreen } from './StartupScreen'

const mockHide = jest.fn()
jest.mock('expo-splash-screen', () => ({ hide: () => mockHide() }))

const layout = { nativeEvent: { layout: { width: 390, height: 844 } } }
beforeEach(() => {
  jest.useFakeTimers()
  mockHide.mockClear()
})
afterEach(() => {
  jest.useRealTimers()
})
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ bg: '#F4F4F6', text: '#111113', text2: '#6B6B76', text3: '#A3A3AD', accent: '#3366FF' }) }))
it('renders the product mark and a real preparation notice without a countdown', async () => {
  const view = await render(<StartupScreen />)
  expect(mockHide).not.toHaveBeenCalled()
  await fireEvent(view.getByTestId('product-startup'), 'layout', layout)
  // The launch screen stays a moment: a start ready by then never shows this page.
  await act(async () => {
    await jest.advanceTimersByTimeAsync(2999)
  })
  expect(mockHide).not.toHaveBeenCalled()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(1)
  })
  expect(mockHide).toHaveBeenCalledTimes(1)
  expect(view.getByLabelText('消息')).toBeTruthy()
  expect(view.getByText('正在准备消息…')).toBeTruthy()
  expect(view.getByTestId('product-startup').props.accessibilityViewIsModal).toBe(true)
})

it('leaves the launch screen up no longer once it has gone', async () => {
  const view = await render(<StartupScreen />)
  await fireEvent(view.getByTestId('product-startup'), 'layout', layout)
  // Ready meanwhile: the page goes, and the chats' own handover hides the launch screen.
  await view.unmount()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(5000)
  })
  expect(mockHide).not.toHaveBeenCalled()
})

it('shows at once what a sign-out or a slow start needs', async () => {
  const leaving = await render(<StartupScreen leaving />)
  await fireEvent(leaving.getByTestId('product-startup'), 'layout', layout)
  expect(mockHide).toHaveBeenCalledTimes(1)
  await leaving.unmount()
  const slow = await render(<StartupScreen onContinue={() => {}} />)
  await fireEvent(slow.getByTestId('product-startup'), 'layout', layout)
  expect(mockHide).toHaveBeenCalledTimes(2)
  expect(slow.getByText('继续进入')).toBeTruthy()
})
