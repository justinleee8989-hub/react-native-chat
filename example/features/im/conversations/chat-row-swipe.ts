import { createContext, useMemo, useRef } from 'react'

/** What a chat row's swipe exposes to the list: closing it. */
export type SwipeRow = { close: () => void }

/**
 * The chat list's open swipe row, one at a time: a row that opens closes the one open before it, and
 * a touch anywhere on the page but that row closes it (`touchStart`), as do the list's scrolling.
 * A tap that closed a row does nothing more (`swallowTap`): it does not open the chat it landed on.
 */
export type ChatRowSwipeGroup = {
  opened: (row: SwipeRow) => void
  closed: (row: SwipeRow) => void
  /** Closes the open row, if any. */
  close: () => void
  /** A touch began in `row`: its own touch start runs before the page's, which this tells. */
  touchRow: (row: SwipeRow) => void
  /** The page's touch start: closes the open row unless the touch is in it. */
  touchStart: () => void
  /** The touch that is ending closed a row: its tap is not the row's. */
  swallowTap: () => boolean
}

export const ChatRowSwipeContext = createContext<ChatRowSwipeGroup | null>(null)

export function useChatRowSwipeGroup (): ChatRowSwipeGroup {
  const open = useRef<SwipeRow | null>(null)
  const touched = useRef<SwipeRow | null>(null)
  const swallow = useRef(false)
  return useMemo(() => {
    const close = () => {
      const row = open.current
      open.current = null
      row?.close()
      return !!row
    }
    return {
      opened: row => {
        if (open.current && open.current !== row)
          open.current.close()
        open.current = row
      },
      closed: row => {
        if (open.current === row)
          open.current = null
      },
      close: () => {
        close()
      },
      touchRow: row => {
        touched.current = row
      },
      touchStart: () => {
        const row = touched.current
        touched.current = null
        swallow.current = !!open.current && open.current !== row && close()
      },
      swallowTap: () => swallow.current,
    }
  }, [])
}
