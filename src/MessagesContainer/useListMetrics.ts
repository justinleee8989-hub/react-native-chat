import { useCallback, useEffect, useMemo, useState } from 'react'
import { LayoutChangeEvent } from 'react-native'
import { SharedValue, useAnimatedRef, useDerivedValue, useSharedValue } from 'react-native-reanimated'

import { IMessage, messageListKey } from '../Models'
import { CONTENT_PADDING_BOTTOM, ListState } from './listState'
import { AnimatedListProps } from './types'
import { useScrollContentHeight } from './useScrollContentHeight'

const LAYOUT_SETTLE_MS = 500

/**
 * The list's size and scroll position as shared values, and the layout and content-size
 * handlers that keep them current.
 */
export function useListMetrics<TMessage extends IMessage> (listProps: AnimatedListProps<TMessage> | undefined) {
  const [isListLaidOut, setIsListLaidOut] = useState(false)
  // The list's height for layout (see `MessagesContainer`'s content minimum); `listHeight` is the
  // same on the UI thread.
  const [listLayoutHeight, setListLayoutHeight] = useState(0)
  // Rows slide when they move, but not while the list first lays itself out: it places rows at
  // an estimated height and moves them once they are measured, and on Android those corrections
  // played as messages sliding in each time a chat opened. A chat should open with everything
  // already in place, as Telegram's does, so the slide starts once the first layout has settled.
  const [isLayoutAnimated, setIsLayoutAnimated] = useState(false)
  useEffect(() => {
    if (!isListLaidOut || isLayoutAnimated)
      return
    const timer = setTimeout(() => setIsLayoutAnimated(true), LAYOUT_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [isListLaidOut, isLayoutAnimated])

  const listHeight = useSharedValue(0)
  const contentHeight = useSharedValue(0)
  // The list's scroll offset, from the top, kept on the UI thread by the list itself.
  const scrollOffset = useSharedValue(0)
  const sharedValues = useMemo(() => ({ scrollOffset }), [scrollOffset])
  // Rows' positions count from the first row; the scroll offset counts from the very top, above
  // the list's header ("Load earlier") and, in a conversation shorter than the list, the space
  // that holds it at the bottom. The rows end where the content does, less the footer and the
  // bottom padding, so the offset in the rows' terms is measured from there. The day header, the
  // inline separators and the gradient bubbles read it.
  const rowsHeight = useSharedValue(0)
  const footerSize = useSharedValue(0)
  // The content height as the scroll events report it, with their offset (`useScrollContentHeight`),
  // and as `onContentSizeChange` does when the content changes with no scroll.
  const scrollViewRef = useAnimatedRef<any>()
  const scrolledContentHeight = useSharedValue(0)
  useScrollContentHeight(scrollViewRef, scrolledContentHeight)
  const scrolledY = useDerivedValue(() =>
    scrollOffset.value - (scrolledContentHeight.value - rowsHeight.value - footerSize.value - CONTENT_PADDING_BOTTOM))

  const onLayoutList = useCallback((event: LayoutChangeEvent) => {
    listHeight.set(event.nativeEvent.layout.height)
    setListLayoutHeight(event.nativeEvent.layout.height)
    setIsListLaidOut(true)

    const onLayoutProp = listProps?.onLayout as ((event: LayoutChangeEvent) => void) | undefined
    onLayoutProp?.(event)
  }, [listHeight, listProps])

  // Whether the whole conversation still fits the list (see `maintainScrollAtEnd` below).
  const [isContentShort, setIsContentShort] = useState(true)
  const onContentSizeChange = useCallback((_width: number, height: number) => {
    contentHeight.set(height)
    scrolledContentHeight.set(height)
    // The space holding a short chat at the bottom makes its content exactly as tall as the list.
    const isShort = height <= listHeight.get() + 1
    setIsContentShort(previous => previous === isShort ? previous : isShort)
  }, [contentHeight, scrolledContentHeight, listHeight])
  const onMetricsChange = useCallback((metrics: { footerSize: number }) => {
    footerSize.set(metrics.footerSize)
  }, [footerSize])

  // New messages keep the list at the newest one while it is there (or near), and the newest
  // message comes up from below with the scroll, as the rows above it make room. The follow is
  // immediate while the whole conversation still fits (an animated one holds back the space that
  // keeps a short chat at the bottom, and a reply streaming in restarts it every few frames), and
  // until the first rows past the list's height have settled (they grow from their estimated height
  // as they are measured, and an animated follow played that as the chat scrolling away from its
  // newest message and back). Counted from when they came, not from the first layout: a chat whose
  // history comes later (offline, a slow read) opens empty and lays those rows out then.
  const [isFollowAnimated, setIsFollowAnimated] = useState(false)
  useEffect(() => {
    if (!isListLaidOut || isContentShort || isFollowAnimated)
      return
    const timer = setTimeout(() => setIsFollowAnimated(true), LAYOUT_SETTLE_MS)
    return () => clearTimeout(timer)
  }, [isListLaidOut, isContentShort, isFollowAnimated])
  const maintainScrollAtEnd = useMemo(() => ({ animated: !isContentShort && isFollowAnimated }), [isContentShort, isFollowAnimated])
  // A list started over (`listKey`) lays itself out again from estimated heights: the slide and
  // the animated follow wait for it to settle as they did for the first list. Called while
  // rendering, so its first frame is drawn without them.
  const restartSettling = useCallback(() => {
    setIsLayoutAnimated(false)
    setIsFollowAnimated(false)
  }, [])

  return {
    isListLaidOut,
    isLayoutAnimated,
    listHeight,
    listLayoutHeight,
    contentHeight,
    scrollOffset,
    sharedValues,
    rowsHeight,
    scrolledY,
    scrollViewRef,
    onLayoutList,
    onContentSizeChange,
    onMetricsChange,
    maintainScrollAtEnd,
    restartSettling,
  }
}

/** Keeps `rowsHeight` at the rows' total height, which `scrolledY` measures from. */
export function useRowsHeight (
  isListLaidOut: boolean,
  listState: () => ListState | undefined,
  rowsHeight: SharedValue<number>,
  orderedData: IMessage[]
) {
  useEffect(() => {
    const state = isListLaidOut ? listState() : undefined
    if (!state)
      return
    // The listener only hears changes. On iOS the rows' height has usually settled before this
    // subscribes, so it never fired and the height stayed 0 - putting every gradient bubble a
    // content height off, all of them the gradient's last colour. Start from the last row's end.
    const lastMessage = orderedData[orderedData.length - 1]
    if (lastMessage) {
      const lastId = messageListKey(lastMessage)
      const position = state.positionByKey(lastId)
      if (position != null)
        rowsHeight.set(position + (state.sizes.get(lastId) ?? 0))
    }
    return state.listen('totalSize', size => {
      rowsHeight.set(size)
    })
  }, [isListLaidOut, listState, rowsHeight, orderedData])
}
