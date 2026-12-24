import { AppState } from 'react-native'
import { beforeEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { useRingtone } from './useRingtone'
import { useRingtone as useAndroidRingtone } from './useRingtone.android'

const mockPlay = jest.fn()
const mockStop = jest.fn()
jest.mock('../shared/sound', () => ({ playSound: (...args: unknown[]) => mockPlay(...args), stopSound: (...args: unknown[]) => mockStop(...args) }))

let listener: ((state: string) => void) | undefined
beforeEach(() => {
  jest.clearAllMocks()
  Object.defineProperty(AppState, 'currentState', { value: 'background', configurable: true })
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    listener = handler as (state: string) => void
    return { remove: () => {} } as any
  })
})

it('rings on Android only with the app in front, where the notification does not', async () => {
  await renderHook(() => useAndroidRingtone(true))
  expect(mockPlay).not.toHaveBeenCalled()
  await act(() => listener!('active'))
  expect(mockPlay).toHaveBeenCalledWith('ringtone', true)
  await act(() => listener!('inactive'))
  expect(mockStop).toHaveBeenCalledWith('ringtone')
})

it('rings elsewhere whether in front or not', async () => {
  const { rerender } = await renderHook((ringing: boolean) => useRingtone(ringing), { initialProps: true })
  expect(mockPlay).toHaveBeenCalledTimes(1)
  await rerender(false)
  expect(mockStop).toHaveBeenCalledTimes(1)
})
