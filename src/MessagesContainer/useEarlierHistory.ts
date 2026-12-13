import { useEffect, useRef, useState } from 'react'
import { runOnJS, SharedValue, useAnimatedReaction } from 'react-native-reanimated'

/** How near its top, in screens, the list has to be for earlier history to load. */
export const EARLIER_HISTORY_SCREENS = 1

/** How long to wait before asking again after a page that brought nothing (offline, too slow). */
const RETRY_DELAYS_MS = [2000, 5000, 15000, 30000]

/**
 * Whether the list is within `EARLIER_HISTORY_SCREENS` of its top, worked out on the UI thread
 * and handed to JS only when it changes.
 */
export function useIsNearTop (scrollOffset: SharedValue<number>, listHeight: SharedValue<number>) {
  const [isNearTop, setIsNearTop] = useState(false)
  useAnimatedReaction(
    () => listHeight.value > 0 && scrollOffset.value <= EARLIER_HISTORY_SCREENS * listHeight.value,
    (isNear, wasNear) => {
      if (isNear !== wasNear)
        runOnJS(setIsNearTop)(isNear)
    }
  )
  return isNearTop
}

/**
 * Earlier history loads whenever three things hold: the list is near its top, there is more
 * history, and nothing is loading. It is worked out again whenever one of them changes - a load
 * ending, the list scrolling, the chat settling - not taken from the list's "start reached"
 * event. That event comes once per approach to the top; one that came while a page was still
 * loading could load nothing, and at the very top nothing scrolls to send another, so the chat
 * stopped loading history (Android, 2026-12-10).
 *
 * A page that brings nothing while there is still more history (offline, a timeout) is asked for
 * again only after a growing delay, or the list would ask for it in a loop.
 *
 * The next page is asked for a frame after the messages last changed, once the list has drawn the
 * page that came. Asked for at once, it went out in the same JS task that put the page in the list,
 * and the app re-rendered for it there too: near the top the list loaded three pages back to back
 * and held JS for 0.3-0.5s at a time, and a fling toward history went blank for up to 0.75s
 * (Xiaomi, 2026-12-10).
 */
export function useEarlierHistory ({ loadEarlier, isNearTop, isAvailable, isLoading, isSettled, messageCount }: {
  loadEarlier: () => void
  /** `useIsNearTop`. */
  isNearTop: boolean
  /** There is earlier history, and the app loads it as the list scrolls. */
  isAvailable: boolean
  isLoading: boolean
  /** The chat has opened and its first layout has settled: nothing loads while it opens. */
  isSettled: boolean
  messageCount: number
}) {
  // The message count when this asked for a page, until that load ends.
  const askedAt = useRef<number | null>(null)
  const failures = useRef(0)
  const [isWaiting, setIsWaiting] = useState(false)

  // The message count the list has drawn: it catches up a frame after the messages change.
  const [drawnCount, setDrawnCount] = useState(messageCount)
  const isDrawing = drawnCount !== messageCount
  useEffect(() => {
    if (!isDrawing)
      return
    const frame = requestAnimationFrame(() => setDrawnCount(messageCount))
    return () => cancelAnimationFrame(frame)
  }, [isDrawing, messageCount])

  useEffect(() => {
    if (isLoading || isDrawing)
      return
    if (askedAt.current !== null) {
      const brought = messageCount > askedAt.current
      askedAt.current = null
      if (brought) {
        failures.current = 0
      } else if (isAvailable) {
        failures.current += 1
        setIsWaiting(true)
        return
      }
    }
    if (!isNearTop || !isAvailable || !isSettled || isWaiting)
      return
    askedAt.current = messageCount
    loadEarlier()
  }, [isNearTop, isAvailable, isLoading, isDrawing, isSettled, isWaiting, messageCount, loadEarlier])

  useEffect(() => {
    if (!isWaiting)
      return
    const delay = RETRY_DELAYS_MS[Math.min(failures.current - 1, RETRY_DELAYS_MS.length - 1)]
    const timer = setTimeout(() => setIsWaiting(false), delay)
    return () => clearTimeout(timer)
  }, [isWaiting])
}
