import { act, renderHook } from '@testing-library/react-native'

import { useDrawDistanceVersion } from '../MessagesContainer/useDrawDistanceVersion'

describe('useDrawDistanceVersion', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => jest.useRealTimers())

  it('passes the app\'s version through, and changes it once the grown distance has settled', async () => {
    const { result, rerender } = await renderHook(
      ({ distance, version }: { distance?: number, version?: string }) => useDrawDistanceVersion(distance, version),
      { initialProps: { distance: 0, version: 'v1' } }
    )
    expect(result.current).toBe('v1')

    await rerender({ distance: 1400, version: 'v1' })
    expect(result.current).toBe('v1')
    await act(async () => {
      jest.advanceTimersByTime(600)
    })
    expect(result.current).toBe('v1:draw1')
  })

  it('changes again only when the distance grows, not when it shrinks', async () => {
    const { result, rerender } = await renderHook(
      ({ distance }: { distance?: number }) => useDrawDistanceVersion(distance, undefined),
      { initialProps: { distance: 0 } }
    )
    expect(result.current).toBeUndefined()
    await rerender({ distance: 1400 })
    await act(async () => {
      jest.advanceTimersByTime(600)
    })
    expect(result.current).toBe(':draw1')
    await rerender({ distance: 800 })
    await act(async () => {
      jest.advanceTimersByTime(600)
    })
    expect(result.current).toBe(':draw1')
    await rerender({ distance: 2400 })
    await act(async () => {
      jest.advanceTimersByTime(600)
    })
    expect(result.current).toBe(':draw2')
  })
})
