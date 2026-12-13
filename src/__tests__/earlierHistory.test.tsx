import { act, renderHook } from '@testing-library/react-native'

import { useEarlierHistory } from '../MessagesContainer/useEarlierHistory'

type Props = {
  isNearTop: boolean
  isLoading: boolean
  messageCount: number
  isAvailable?: boolean
  isSettled?: boolean
}

async function setup (initial: Props) {
  const loadEarlier = jest.fn()
  const hook = await renderHook(
    ({ isAvailable = true, isSettled = true, ...rest }: Props) =>
      useEarlierHistory({ loadEarlier, isAvailable, isSettled, ...rest }),
    { initialProps: initial }
  )
  return { loadEarlier, rerender: hook.rerender }
}

// The frame after the messages change, when the list has drawn them (see useEarlierHistory).
let frames: FrameRequestCallback[] = []
const drawFrame = async () => {
  const pending = frames
  frames = []
  await act(async () => {
    pending.forEach(callback => callback(0))
  })
}

beforeEach(() => {
  frames = []
  jest.spyOn(global, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback))
  jest.spyOn(global, 'cancelAnimationFrame').mockImplementation(() => {})
})

afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})

it('loads when the list is near its top, there is more history and nothing is loading', async () => {
  const { loadEarlier } = await setup({ isNearTop: true, isLoading: false, messageCount: 30 })
  expect(loadEarlier).toHaveBeenCalledTimes(1)
})

it('does not load away from the top, while loading, at the end of history, or while the chat opens', async () => {
  for (const props of [
    { isNearTop: false, isLoading: false, messageCount: 30 },
    { isNearTop: true, isLoading: true, messageCount: 30 },
    { isNearTop: true, isLoading: false, messageCount: 30, isAvailable: false },
    { isNearTop: true, isLoading: false, messageCount: 30, isSettled: false },
  ]) {
    const { loadEarlier } = await setup(props)
    expect(loadEarlier).not.toHaveBeenCalled()
  }
})

it('loads on reaching the top', async () => {
  const { loadEarlier, rerender } = await setup({ isNearTop: false, isLoading: false, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: false, messageCount: 30 })
  expect(loadEarlier).toHaveBeenCalledTimes(1)
})

// The list's "start reached" event, coming while a refresh was loading, was lost, and at the very
// top nothing scrolled to send another: history stopped loading.
it('loads once a running load ends with the list still at its top', async () => {
  const { loadEarlier, rerender } = await setup({ isNearTop: true, isLoading: true, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: false, messageCount: 31 })
  await drawFrame()
  expect(loadEarlier).toHaveBeenCalledTimes(1)
})

it('goes on loading page after page while the list stays near its top, and stops once it is not', async () => {
  const { loadEarlier, rerender } = await setup({ isNearTop: true, isLoading: false, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: true, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: false, messageCount: 60 })
  await drawFrame()
  expect(loadEarlier).toHaveBeenCalledTimes(2)
  await rerender({ isNearTop: true, isLoading: true, messageCount: 60 })
  await rerender({ isNearTop: false, isLoading: false, messageCount: 90 })
  await drawFrame()
  expect(loadEarlier).toHaveBeenCalledTimes(2)
})

// Asked for in the same JS task that put the page in the list, three pages came back to back and
// held JS for up to 0.5s at a time: a fling toward history went blank (Xiaomi, 2026-12-10).
it('asks for the next page only once the list has drawn the page that came', async () => {
  const { loadEarlier, rerender } = await setup({ isNearTop: true, isLoading: false, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: true, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: false, messageCount: 80 })
  expect(loadEarlier).toHaveBeenCalledTimes(1)
  await drawFrame()
  expect(loadEarlier).toHaveBeenCalledTimes(2)
})

it('waits before asking again after a page that brought nothing (offline)', async () => {
  jest.useFakeTimers()
  const { loadEarlier, rerender } = await setup({ isNearTop: true, isLoading: false, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: true, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: false, messageCount: 30 })
  expect(loadEarlier).toHaveBeenCalledTimes(1)
  await act(async () => {
    jest.advanceTimersByTime(1900)
  })
  expect(loadEarlier).toHaveBeenCalledTimes(1)
  await act(async () => {
    jest.advanceTimersByTime(200)
  })
  expect(loadEarlier).toHaveBeenCalledTimes(2)
  // Failing again, it waits longer.
  await rerender({ isNearTop: true, isLoading: true, messageCount: 30 })
  await rerender({ isNearTop: true, isLoading: false, messageCount: 30 })
  await act(async () => {
    jest.advanceTimersByTime(4000)
  })
  expect(loadEarlier).toHaveBeenCalledTimes(2)
  await act(async () => {
    jest.advanceTimersByTime(1100)
  })
  expect(loadEarlier).toHaveBeenCalledTimes(3)
})
