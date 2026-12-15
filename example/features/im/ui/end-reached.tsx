import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef } from 'react'
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native'

/** How near its end (px) a list with more to read starts reading it. */
export const END_REACHED_DISTANCE = 600

type Loader = { current: (() => void) | undefined }
type EndReached = {
  /** A list's 加载更多 (`LoadMore`), run when the scroll view nears its end. */
  add: (loader: Loader) => () => void
  /** Looks whether the end is near; `afterRead`: only if the content changed since the last read. */
  check: (afterRead?: boolean) => void
}

const EndReachedContext = createContext<EndReached | undefined>(undefined)

/** The scroll view a `LoadMore` is in, if it reads on by itself (`useEndReached`). */
export const useEndReachedScroll = () => useContext(EndReachedContext)

/**
 * Reads on as a scroll view nears its end, or while its content does not fill it: `onEndReached`
 * and every `LoadMore` in it. No 加载更多 to press (2026-12-15).
 *
 * A read that changed nothing (it failed, the page says so) is not run again by itself: only when
 * the content changes, or the user scrolls.
 */
export function useEndReached (onEndReached?: () => void) {
  const viewport = useRef(0)
  const content = useRef(0)
  const offset = useRef(0)
  const readAt = useRef<number>(undefined)
  const own = useRef(onEndReached)
  const loaders = useRef(new Set<Loader>())
  const check = useCallback((afterRead = false) => {
    // Not before both sizes are known: an unmeasured list looked empty, so at its end.
    if (viewport.current <= 0 || content.current <= 0 || offset.current + viewport.current < content.current - END_REACHED_DISTANCE)
      return
    if (afterRead && readAt.current === content.current)
      return
    if (!own.current && ![...loaders.current].some(loader => loader.current))
      return
    readAt.current = content.current
    own.current?.()
    loaders.current.forEach(loader => loader.current?.())
  }, [])
  // A new `onEndReached` (more came, a failed read was cleared) looks again where the list is.
  useEffect(() => {
    own.current = onEndReached
    if (onEndReached)
      check()
  }, [onEndReached, check])
  const context = useMemo<EndReached>(() => ({
    add: loader => {
      loaders.current.add(loader)
      return () => {
        loaders.current.delete(loader)
      }
    },
    check,
  }), [check])
  const scrollProps = useMemo(() => ({
    scrollEventThrottle: 100,
    onLayout: (event: LayoutChangeEvent) => {
      viewport.current = event.nativeEvent.layout.height
      check()
    },
    onContentSizeChange: (_: number, height: number) => {
      content.current = height
      check()
    },
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offset.current = event.nativeEvent.contentOffset.y
      check()
    },
  }), [check])
  return { context, scrollProps }
}

export function EndReachedProvider ({ value, children }: React.PropsWithChildren<{ value: EndReached }>) {
  return <EndReachedContext.Provider value={value}>{children}</EndReachedContext.Provider>
}
