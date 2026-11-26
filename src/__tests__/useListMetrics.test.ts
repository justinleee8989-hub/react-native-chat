import type { LayoutChangeEvent } from 'react-native'
import { act, renderHook } from '@testing-library/react-native'

import { useListMetrics } from '../MessagesContainer/useListMetrics'

const layout = (height: number) => ({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height } } }) as LayoutChangeEvent

describe('useListMetrics', () => {
  it('keeps a long chat at its newest message without animating until the first layout has settled', async () => {
    jest.useFakeTimers()
    try {
      const { result } = await renderHook(() => useListMetrics(undefined))
      await act(async () => {
        result.current.onLayoutList(layout(600))
        result.current.onContentSizeChange(390, 2400)
      })
      // Rows measured taller than estimated as the chat opens: followed at once, not scrolled to.
      expect(result.current.maintainScrollAtEnd).toEqual({ animated: false })
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      expect(result.current.maintainScrollAtEnd).toEqual({ animated: true })
    } finally {
      jest.useRealTimers()
    }
  })

  it('counts the settling from when a long history comes, not from the first layout', async () => {
    jest.useFakeTimers()
    try {
      const { result } = await renderHook(() => useListMetrics(undefined))
      // Opened before its history came: empty, then long a while later.
      await act(async () => {
        result.current.onLayoutList(layout(600))
        result.current.onContentSizeChange(390, 600)
        jest.advanceTimersByTime(1000)
      })
      await act(async () => {
        result.current.onContentSizeChange(390, 2400)
      })
      expect(result.current.maintainScrollAtEnd).toEqual({ animated: false })
      await act(async () => {
        jest.advanceTimersByTime(500)
      })
      expect(result.current.maintainScrollAtEnd).toEqual({ animated: true })
    } finally {
      jest.useRealTimers()
    }
  })

  it('follows a short chat at once, settled or not', async () => {
    jest.useFakeTimers()
    try {
      const { result } = await renderHook(() => useListMetrics(undefined))
      await act(async () => {
        result.current.onLayoutList(layout(600))
        result.current.onContentSizeChange(390, 600)
        jest.advanceTimersByTime(500)
      })
      expect(result.current.maintainScrollAtEnd).toEqual({ animated: false })
    } finally {
      jest.useRealTimers()
    }
  })
})
