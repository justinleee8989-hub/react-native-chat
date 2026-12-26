import React from 'react'
import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, render } from '@testing-library/react-native'
import PrivacyScreen from './PrivacyScreen'

let mockOn = false
const mockSecure: boolean[] = []
jest.mock('../ui/preferences', () => ({ usePrivacyScreen: () => mockOn }))
jest.mock('../ui/theme', () => ({ useProductTheme: () => ({ bg: '#000' }) }))
jest.mock('../ui/TopLayer', () => ({ TopLayer: ({ children }: React.PropsWithChildren) => children }))
jest.mock('expo-modules-core', () => ({ requireOptionalNativeModule: () => ({ setSecureScreen: async (enabled: boolean) => mockSecure.push(enabled) > 0 }) }))

let changed: ((state: string) => void) | undefined
beforeEach(() => {
  mockSecure.length = 0
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((_type: string, listener: (state: string) => void) => {
    changed = listener
    return { remove: () => {} }
  }) as never)
})

it('marks the window secure and covers the app while it is not in the foreground', async () => {
  mockOn = true
  const view = await render(<PrivacyScreen />)
  expect(mockSecure.at(-1)).toBe(true)
  await act(() => changed?.('active'))
  expect(view.queryByTestId('privacy-cover')).toBeNull()
  await act(() => changed?.('inactive'))
  expect(view.getByTestId('privacy-cover')).toBeTruthy()
  await act(() => changed?.('active'))
  expect(view.queryByTestId('privacy-cover')).toBeNull()
})

it('off, it lets the window be captured and never covers', async () => {
  mockOn = false
  const view = await render(<PrivacyScreen />)
  expect(mockSecure.at(-1)).toBe(false)
  await act(() => changed?.('background'))
  expect(view.queryByTestId('privacy-cover')).toBeNull()
})
