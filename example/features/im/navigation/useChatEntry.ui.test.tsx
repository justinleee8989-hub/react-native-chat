import { useEffect as mockEffect } from 'react'
import { afterEach, expect, it, jest } from '@jest/globals'
import { act, renderHook } from '@testing-library/react-native'
import { isChatEntryReady, notifyChatEntryReady } from './chat-entry'
import { HISTORY_WAIT, useChatEntry, useChatEntryReady } from './useChatEntry'

let mockFocused = true
afterEach(() => {
  mockFocused = true
})
const mockReport = jest.fn()
const mockPrefetch = jest.fn()
const mockHistory = jest.fn<() => Promise<void>>(async () => {})
jest.mock('../application/store', () => ({ prefetchConversationHistory: () => mockHistory(), reportError: (error: unknown) => mockReport(error) }))
// Expo's useRouter is memoized: one router object for the life of the screen.
const mockRouter = { prefetch: (href: string) => mockPrefetch(href) }
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useFocusEffect: (effect: () => void | (() => void)) => mockEffect(() => mockFocused ? effect() : undefined, [effect, mockFocused]),
}))
it('keeps the source screen until the actual native list reports ready', async () => {
  const open = jest.fn()
  const view = await renderHook(() => useChatEntry('qa', open))
  await act(async () => view.result.current.open('one'))
  expect(mockPrefetch).toHaveBeenCalledWith('/chats/one')
  expect(open).not.toHaveBeenCalled()
  await act(() => notifyChatEntryReady('qa', 'one'))
  expect(open).toHaveBeenCalledWith('/chats/one')
})
it('does not navigate an old account or superseded conversation after readiness', async () => {
  const open = jest.fn()
  const view = await renderHook<ReturnType<typeof useChatEntry>, { account: string }>(({ account }) => useChatEntry(account, open), { initialProps: { account: 'qa' } })
  await act(async () => view.result.current.open('one'))
  await act(async () => view.result.current.open('two'))
  await act(() => notifyChatEntryReady('qa', 'one'))
  expect(open).not.toHaveBeenCalled()
  await view.rerender({ account: 'other' })
  await act(() => notifyChatEntryReady('qa', 'two'))
  expect(open).not.toHaveBeenCalled()
})

it('enters cached history without starting a refresh before navigation', async () => {
  const open = jest.fn()
  const view = await renderHook(() => useChatEntry('qa', open, () => true))
  await act(async () => view.result.current.open('cached'))
  expect(mockHistory).not.toHaveBeenCalled()
  expect(mockPrefetch).toHaveBeenCalledWith('/chats/cached')
  await act(() => notifyChatEntryReady('qa', 'cached'))
  expect(open).toHaveBeenCalledWith('/chats/cached')
})

it('reuses readiness of a still-mounted history page without waiting for another onReady event', async () => {
  const page = await renderHook(() => useChatEntryReady('mounted-qa', 'history', true))
  await act(() => page.result.current())
  const open = jest.fn()
  const entry = await renderHook(() => useChatEntry('mounted-qa', open, () => true))
  await act(() => entry.result.current.prepare('history'))
  await act(async () => entry.result.current.open('history'))
  expect(open).toHaveBeenCalledWith('/chats/history')
  expect(mockPrefetch).not.toHaveBeenCalled()
  await page.unmount()
  open.mockClear()
  await act(async () => entry.result.current.open('history'))
  expect(open).not.toHaveBeenCalled()
  await entry.unmount()
})
it('starts the native page while an uncached SDK history read is still pending', async () => {
  let finish!: () => void
  mockHistory.mockImplementationOnce(() => new Promise<void>(resolve => {
    finish = resolve
  }))
  const open = jest.fn()
  const entry = await renderHook(() => useChatEntry('parallel-qa', open))
  await act(async () => entry.result.current.open('history'))
  expect(mockPrefetch).toHaveBeenCalledWith('/chats/history')
  expect(open).not.toHaveBeenCalled()
  await act(() => finish())
  await act(() => notifyChatEntryReady('parallel-qa', 'history'))
  expect(open).toHaveBeenCalledWith('/chats/history')
})

it('prepares one cached route while the list is idle without fetching or navigating', async () => {
  jest.useFakeTimers()
  try {
    const open = jest.fn()
    const view = await renderHook(() => useChatEntry('warm-qa', open, () => true, 'recent'))
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    expect(mockPrefetch).toHaveBeenCalledWith('/chats/recent')
    expect(mockHistory).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
    await view.unmount()
  } finally {
    jest.useRealTimers()
  }
})
it('prepares on press-in without navigating or changing the selected conversation', async () => {
  const open = jest.fn()
  const view = await renderHook(() => useChatEntry('touch-qa', open, () => true))
  await act(() => view.result.current.prepare('touch'))
  expect(mockPrefetch).toHaveBeenCalledWith('/chats/touch')
  expect(open).not.toHaveBeenCalled()
  expect(mockHistory).not.toHaveBeenCalled()
})

it('deduplicates press-in and repeated clicks until navigation takes focus', async () => {
  const open = jest.fn()
  const view = await renderHook(() => useChatEntry('repeat', open, () => true))
  await act(() => {
    view.result.current.prepare('one'); view.result.current.prepare('one')
  })
  await act(async () => {
    view.result.current.open('one'); view.result.current.open('one')
  })
  expect(mockPrefetch).toHaveBeenCalledTimes(1)
  await act(() => notifyChatEntryReady('repeat', 'one'))
  await act(async () => view.result.current.open('one'))
  expect(open).toHaveBeenCalledTimes(1)
})
it('prepares a conversation again after another one replaced its off-screen page', async () => {
  const open = jest.fn()
  const view = await renderHook(() => useChatEntry('replace', open, () => true))
  const prefetched = (href: string) => mockPrefetch.mock.calls.filter(call => call[0] === href).length
  await act(() => view.result.current.prepare('first'))
  await act(() => view.result.current.prepare('second'))
  await act(() => view.result.current.prepare('first'))
  expect(prefetched('/chats/first')).toBe(2)
  expect(prefetched('/chats/second')).toBe(1)
})
it('does not navigate to a blank page when layout readiness times out', async () => {
  jest.useFakeTimers()
  try {
    const open = jest.fn()
    const view = await renderHook(() => useChatEntry('timeout', open, () => true))
    await act(async () => view.result.current.open('one'))
    await act(async () => {
      jest.advanceTimersByTime(1500)
    })
    expect(open).not.toHaveBeenCalled()
    expect(mockReport).toHaveBeenCalled()
    await view.unmount()
  } finally {
    jest.useRealTimers()
  }
})

it('revokes readiness immediately on blur even while the old page stays mounted', async () => {
  mockFocused = false
  const page = await renderHook(() => useChatEntryReady('lifecycle', 'one', true))
  await act(() => page.result.current())
  expect(isChatEntryReady('lifecycle', 'one')).toBe(true)
  mockFocused = true
  await page.rerender(undefined)
  mockFocused = false
  await page.rerender(undefined)
  expect(isChatEntryReady('lifecycle', 'one')).toBe(false)
  await page.unmount()
})

it('opens a chat whose history the SDK is slow to read instead of waiting on it', async () => {
  jest.useFakeTimers()
  try {
    mockHistory.mockImplementationOnce(() => new Promise(() => {}))
    const open = jest.fn()
    const entry = await renderHook(() => useChatEntry('slow-qa', open))
    await act(async () => entry.result.current.open('slow'))
    expect(open).not.toHaveBeenCalled()
    // The page mounted for the entry has no history yet; it gives up waiting on it as well.
    const page = await renderHook(() => useChatEntryReady('slow-qa', 'slow', false))
    await act(() => page.result.current())
    await act(async () => jest.advanceTimersByTime(HISTORY_WAIT))
    await act(() => Promise.resolve())
    expect(open).toHaveBeenCalledWith('/chats/slow')
    expect(mockReport).not.toHaveBeenCalled()
    await page.unmount()
  } finally {
    jest.useRealTimers()
  }
})

it('stays ready for an open chat whose messages go after its history came', async () => {
  const page = await renderHook<() => void, { loaded: boolean }>(({ loaded }) => useChatEntryReady('cleared-qa', 'cleared', loaded), { initialProps: { loaded: true } })
  await act(() => page.result.current())
  expect(isChatEntryReady('cleared-qa', 'cleared')).toBe(true)
  // The chat cleared, or every message past its auto-delete time.
  await page.rerender({ loaded: false })
  expect(isChatEntryReady('cleared-qa', 'cleared')).toBe(true)
  await page.unmount()
})

it('lays out a warm chat whose history comes after the list took focus, once, and not over another', async () => {
  jest.useFakeTimers()
  try {
    mockPrefetch.mockClear()
    const open = jest.fn()
    let read = new Set<string>()
    const view = await renderHook<ReturnType<typeof useChatEntry>, { warm?: string }>(
      ({ warm }) => useChatEntry('late-warm', open, id => read.has(id), warm), { initialProps: { warm: undefined } })
    await act(async () => {
      jest.advanceTimersByTime(300)
    })
    expect(mockPrefetch).not.toHaveBeenCalled()
    // The top chat's history is read ahead: it becomes the warm chat.
    read = new Set(['top'])
    await view.rerender({ warm: 'top' })
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    expect(mockPrefetch).toHaveBeenCalledTimes(1)
    expect(mockPrefetch).toHaveBeenCalledWith('/chats/top')
    // Another chat read later does not replace the one laid out.
    read = new Set(['top', 'next'])
    await view.rerender({ warm: 'next' })
    await act(async () => {
      jest.advanceTimersByTime(200)
    })
    expect(mockPrefetch.mock.calls).toEqual([['/chats/top']])
    expect(open).not.toHaveBeenCalled()
    await view.unmount()
  } finally {
    jest.useRealTimers()
  }
})
