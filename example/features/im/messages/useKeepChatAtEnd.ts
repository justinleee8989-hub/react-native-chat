import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { useFocusEffect } from 'expo-router'
import { callPage } from '../calls/call-page'

interface List {
  scrollToEnd: (params?: { animated?: boolean }) => void
  getState?: () => { isAtEnd?: boolean, isNearEnd?: boolean }
}

/**
 * Keeps a chat at its end when the user comes (back) to it. `toEnd` is false for a chat opened on a
 * message of its own (search, a reply's quote), which stays on that message.
 *
 * - Back from a call, the chat shows its end, where the call's record lands. It goes there while
 *   the call page covers it, at once: scrolled after the page closed, the list was seen moving, and
 *   moved again as the record arrived.
 * - Opened, the chat shows its end even when it was built ahead, off screen (the chat list
 *   prepares the last one opened), and back from anywhere else (its info page), a chat left at its
 *   end shows its end again: messages that came meanwhile were added while it was not on screen,
 *   and it opened where it had been, with them below the composer and nothing saying so. A chat
 *   left scrolled up keeps its place.
 *
 * At its end, the list keeps to the end as new rows come.
 */
export function useKeepChatAtEnd (list: { current: List | null }, toEnd: boolean) {
  const covered = useSyncExternalStore(callPage.subscribe, callPage.covered, callPage.covered)
  const wasCovered = useRef(covered)
  useEffect(() => {
    const opened = !wasCovered.current && covered
    wasCovered.current = covered
    if (opened)
      list.current?.scrollToEnd({ animated: false })
  }, [covered, list])
  // Until it is first on screen, as if it had been left at its end.
  const leftAtEnd = useRef(toEnd)
  useFocusEffect(useCallback(() => {
    if (leftAtEnd.current)
      list.current?.scrollToEnd({ animated: false })
    return () => {
      const state = list.current?.getState?.()
      leftAtEnd.current = !!(state?.isAtEnd || state?.isNearEnd)
    }
  }, [list]))
}
