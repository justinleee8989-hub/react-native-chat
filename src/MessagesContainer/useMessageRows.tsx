import React, { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react'
import { SharedValue } from 'react-native-reanimated'

import { IMessage, messageListKey } from '../Models'
import { createStore } from '../store'
import { MessageRow } from './components/Item'
import { RowTargets, useStableRowConfig } from './rowConfig'
import { MessageRowStore, sameOrder } from './rowStore'
import { DaysPositions, MessagesContainerProps } from './types'

/** How long after a chat opens its first messages still count as its history (see `listKey`). */
const OPENING_MS = 1500

/** The list's shared values every row reads through the row config. */
interface RowSharedValues {
  scrolledY: SharedValue<number>
  daysPositions: SharedValue<DaysPositions>
  listHeight: SharedValue<number>
  floatingRenderedDate: SharedValue<number | undefined>
  floatingDayOpacity: SharedValue<number>
}

/**
 * What the rows read: the row store, the shared row config and the per-row targets, plus the
 * list's data in display order and where it opens.
 */
export function useMessageRows<TMessage extends IMessage> (
  props: MessagesContainerProps<TMessage>,
  sharedValues: RowSharedValues
) {
  const {
    messages = [],
    isInverted = true,
    isDayAnimationEnabled = true,
    firstUnreadMessageId,
    isLocatingMessage = false,
  } = props
  const { scrolledY, daysPositions, listHeight, floatingRenderedDate, floatingDayOpacity } = sharedValues

  // The messages by id, for the rows to subscribe to (see rowStore). Synced while rendering so
  // rows mounting now read the new messages; rows already on screen hear about it on commit.
  const [rowStore] = useState(() => new MessageRowStore<TMessage>())
  rowStore.sync(messages, isInverted)
  useLayoutEffect(() => {
    rowStore.flush()
  })

  // The list's data keeps its identity while the ids and their order do: a status change,
  // a reaction or a streamed token then leaves the list and its cells alone.
  // Kept in state, not a ref: a render that changes the order stores the new array (React
  // re-runs that render once, before any child renders).
  const [previousListData, setPreviousListData] = useState(messages)
  const listData = sameOrder(previousListData, messages)
  if (listData !== previousListData)
    setPreviousListData(listData)
  // The list renders oldest first; `messages` comes newest first unless `isInverted` is off.
  const orderedData = useMemo(() => isInverted ? [...listData].reverse() : listData, [listData, isInverted])

  // A chat with unread messages opens on its "Unread Messages" bar, at the top of the screen,
  // and one without them at the newest message. Decided once, when the list first renders.
  const startFor = (data: TMessage[]) => {
    // An empty chat has nowhere to start, and its first messages follow the end like any new ones.
    // Given the scroll to the end, Legend List held back the first message until that scroll was
    // done, which it never was with the keyboard up: the message stayed hidden.
    if (!data.length)
      return {}
    const index = firstUnreadMessageId != null
      ? data.findIndex(message => message._id === firstUnreadMessageId)
      : -1
    // The newest message already is the first unread one: the list starts there anyway.
    return index >= 0 && index < data.length - 1
      ? { initialScrollIndex: { index, viewPosition: 0 } }
      : { initialScrollAtEnd: true }
  }
  // A chat whose messages are still being read when it opens first renders empty. Followed to its
  // end as its rows came and were measured, it opened at its oldest rows and rolled down to the
  // newest over half a second. Messages that come while it is opening are its history, not new
  // ones: the list starts over (`listKey`) with them, at the newest message or the unread bar.
  // Later, a first message (sent or received) follows the end as above.
  // The same goes for a chat that opens on a few messages received while it was closed: its history
  // came in above them a moment later, and Legend List drew that frame at the top of the history,
  // whose first row has no message above it and so showed its sender's name, before it went
  // down to the newest (iPhone, 2026-12-11). Older messages coming in above while it opens start
  // the list over too, until the user drags the list: from then on what comes above is the page
  // they scrolled up for, and starting over would take them back down (`endOpening`).
  const oldestId = orderedData[0]?._id
  const [opening, setOpening] = useState(() => ({ initialScroll: startFor(orderedData), restarts: 0, waiting: !orderedData.length, oldestId }))
  const [isOpening, setIsOpening] = useState(true)
  useEffect(() => {
    const timer = setTimeout(() => setIsOpening(false), OPENING_MS)
    return () => clearTimeout(timer)
  }, [])
  const isHistoryAbove = opening.oldestId != null && oldestId !== opening.oldestId &&
    orderedData.some(message => message._id === opening.oldestId)
  if (opening.waiting && orderedData.length)
    setOpening(isOpening
      ? { initialScroll: startFor(orderedData), restarts: opening.restarts + 1, waiting: false, oldestId }
      : { ...opening, waiting: false, oldestId })
  else if (isOpening && isHistoryAbove && !isLocatingMessage)
    setOpening({ initialScroll: startFor(orderedData), restarts: opening.restarts + 1, waiting: false, oldestId })
  else if (isOpening && oldestId !== opening.oldestId)
    setOpening({ ...opening, oldestId })
  const endOpening = useCallback(() => setIsOpening(false), [])
  // The app taking the list to a message (a search result, a link) ends the opening too, as a drag
  // does: history coming in above that message must not start the list over at the newest one.
  // Not before the list has its first messages, which still start it over (above).
  useEffect(() => {
    if (isLocatingMessage && !opening.waiting)
      setIsOpening(false)
  }, [isLocatingMessage, opening.waiting])
  const { initialScroll } = opening
  const listKey = opening.restarts ? `opened-${opening.restarts}` : 'first'

  // What every row shares, kept stable across renders that change nothing a row can see.
  const {
    /* eslint-disable @typescript-eslint/no-unused-vars */
    messages: _messages,
    forwardRef: _forwardRef,
    listProps: _listProps,
    // The list's own chrome; no row draws any of it.
    isTyping: _isTyping,
    renderChatEmpty: _renderChatEmpty,
    renderFooter: _renderFooter,
    renderLoadEarlier: _renderLoadEarlier,
    loadEarlierMessagesProps: _loadEarlierMessagesProps,
    renderTypingIndicator: _renderTypingIndicator,
    typingIndicatorStyle: _typingIndicatorStyle,
    scrollToBottomComponent: _scrollToBottomComponent,
    scrollToBottomStyle: _scrollToBottomStyle,
    scrollToBottomContentStyle: _scrollToBottomContentStyle,
    scrollToBottomOffset: _scrollToBottomOffset,
    isScrollToBottomEnabled: _isScrollToBottomEnabled,
    isScrollToBottomBadgeEnabled: _isScrollToBottomBadgeEnabled,
    isAlignedTop: _isAlignedTop,
    // Concerns two rows at most: read through `useRowSettings` (rowTargets below).
    firstUnreadMessageId: _firstUnreadMessageId,
    /* eslint-enable @typescript-eslint/no-unused-vars */
    ...sharedRowProps
  } = props
  const stableRowProps = useStableRowConfig({
    ...sharedRowProps,
    isInverted,
    isDayAnimationEnabled,
  })
  // The list's shared values join outside the comparison: they keep their identity anyway, and
  // the comparison must only see what the props hand it (see useStableRowConfig).
  const rowConfig = useMemo(() => ({
    ...stableRowProps,
    scrolledY,
    daysPositions,
    listHeight,
    floatingRenderedDate,
    floatingDayOpacity,
  }), [stableRowProps, scrolledY, daysPositions, listHeight, floatingRenderedDate, floatingDayOpacity])

  const [rowTargets] = useState(() => createStore<RowTargets>({ firstUnreadMessageId }))
  // Before paint, so the bar never shows on both rows or neither.
  useLayoutEffect(() => {
    rowTargets.set(prev => prev.firstUnreadMessageId === firstUnreadMessageId ? prev : { ...prev, firstUnreadMessageId })
  }, [rowTargets, firstUnreadMessageId])

  const renderItem = useCallback(({ item }: { item: unknown }): React.ReactElement =>
    <MessageRow id={String((item as TMessage)._id)} />
  , [])

  const keyExtractor = useCallback((item: unknown) => messageListKey(item as TMessage), [])

  return { rowStore, orderedData, initialScroll, listKey, endOpening, rowConfig, rowTargets, renderItem, keyExtractor }
}
