import { Platform } from 'react-native'
import { expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { useMessageLocation } from './useMessageLocation'

const mockEnsureMessageLoaded = jest.fn<(...args: any[]) => Promise<unknown>>()
jest.mock('../application/store', () => ({ ensureMessageLoaded: (...args: any[]) => mockEnsureMessageLoaded(...args), reportError: jest.fn() }))

it('loads a quote target before scrolling to it', async () => {
  let resolveLoad!: () => void
  mockEnsureMessageLoaded.mockImplementationOnce(() => new Promise(resolve => {
    resolveLoad = () => resolve(undefined)
  }))
  const view = await renderHook(() => useMessageLocation('chat-1'))
  const scrollToMessage = jest.fn()
  view.result.current.chatRef.current = { scrollToMessage } as any

  await act(() => view.result.current.requestLocation('message-1'))
  expect(mockEnsureMessageLoaded).toHaveBeenCalledWith('chat-1', 'message-1', expect.any(Function))
  expect(scrollToMessage).not.toHaveBeenCalled()
  await act(async () => resolveLoad())
  await act(async () => new Promise(resolve => setTimeout(resolve, 260)))
  expect(scrollToMessage).toHaveBeenCalledWith('message-1', { animated: true, isHighlighted: true })
})

// A smooth scroll in a browser is stopped by the list's own position fixes as rows get measured,
// and an instant one lands where the rows were guessed to end, so it goes again once they are measured.
it('jumps without animation in a browser, then again once the rows are measured', async () => {
  jest.useFakeTimers()
  const originalPlatform = Platform.OS
  Platform.OS = 'web'
  try {
    mockEnsureMessageLoaded.mockResolvedValueOnce(undefined)
    const view = await renderHook(() => useMessageLocation('chat-1'))
    const scrollToMessage = jest.fn()
    view.result.current.chatRef.current = { scrollToMessage } as any
    await act(async () => view.result.current.requestLocation('message-1'))
    await act(() => jest.advanceTimersByTime(250))
    expect(scrollToMessage).toHaveBeenCalledWith('message-1', { animated: false, isHighlighted: true })
    // Once the rows it passed are measured, it goes there again, and only then lets the list go.
    expect(view.result.current.isLocatingMessage).toBe(true)
    await act(() => jest.advanceTimersByTime(200))
    expect(scrollToMessage).toHaveBeenCalledTimes(2)
    expect(scrollToMessage).toHaveBeenLastCalledWith('message-1', { animated: false })
    expect(view.result.current.isLocatingMessage).toBe(false)
  } finally {
    Platform.OS = originalPlatform
    jest.useRealTimers()
  }
})

it('allows the same quote to be located again', async () => {
  jest.useFakeTimers()
  mockEnsureMessageLoaded.mockResolvedValue(undefined)
  const view = await renderHook(() => useMessageLocation('chat-1'))
  const scrollToMessage = jest.fn()
  view.result.current.chatRef.current = { scrollToMessage } as any

  await act(async () => view.result.current.requestLocation('message-1'))
  await act(() => jest.advanceTimersByTime(250))
  await act(async () => view.result.current.requestLocation('message-1'))
  await act(() => jest.advanceTimersByTime(250))

  expect(mockEnsureMessageLoaded).toHaveBeenCalledTimes(2)
  expect(scrollToMessage).toHaveBeenCalledTimes(2)
  jest.useRealTimers()
})

it('ignores a location load that finishes after unmount', async () => {
  let resolveLoad!: () => void
  mockEnsureMessageLoaded.mockImplementationOnce(() => new Promise(resolve => {
    resolveLoad = () => resolve(undefined)
  }))
  const view = await renderHook(() => useMessageLocation('chat-1'))
  const scrollToMessage = jest.fn()
  view.result.current.chatRef.current = { scrollToMessage } as any
  await act(() => view.result.current.requestLocation('message-1'))
  const isActive = mockEnsureMessageLoaded.mock.calls[0][2]
  await view.unmount()
  expect(isActive()).toBe(false)
  await act(async () => resolveLoad())
  expect(scrollToMessage).not.toHaveBeenCalled()
})

// The chat keeps the list off its end while `isLocatingMessage`: until the list's scroll to the
// message is over, not only until its history has loaded, or the list went to its end between. The
// notice (`locating`) goes once the history has loaded, as before.
it('holds the list off its end until the scroll is over, and stops on a failure', async () => {
  jest.useFakeTimers()
  mockEnsureMessageLoaded.mockResolvedValueOnce(undefined)
  const view = await renderHook(() => useMessageLocation('chat-1'))
  let endScroll!: () => void
  const scrollToMessage = jest.fn(() => new Promise<void>(resolve => {
    endScroll = resolve
  }))
  view.result.current.chatRef.current = { scrollToMessage } as any

  await act(async () => view.result.current.requestLocation('message-1'))
  expect(view.result.current.locating).toBe(false)
  expect(view.result.current.isLocatingMessage).toBe(true)
  await act(() => jest.advanceTimersByTime(250))
  expect(scrollToMessage).toHaveBeenCalledTimes(1)
  expect(view.result.current.isLocatingMessage).toBe(true)
  await act(async () => endScroll())
  expect(view.result.current.isLocatingMessage).toBe(false)

  mockEnsureMessageLoaded.mockRejectedValueOnce(new Error('gone'))
  await act(async () => view.result.current.requestLocation('message-2'))
  expect(view.result.current.isLocatingMessage).toBe(false)
  await act(() => jest.advanceTimersByTime(300))
  expect(scrollToMessage).toHaveBeenCalledTimes(1)
  jest.useRealTimers()
})
