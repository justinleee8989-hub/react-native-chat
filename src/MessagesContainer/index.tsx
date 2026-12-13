import React, { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { KeyboardAwareLegendList } from '@legendapp/list/keyboard'
import { AnimatedLegendList } from '@legendapp/list/reanimated'
import { useSharedValue } from 'react-native-reanimated'
import { BubbleGradientContext, BubbleGradientStore } from '../components/BubbleBackground'
import { useChatKeyboard } from '../components/chatKeyboard'
import { ChatKeyboardLift } from '../components/ChatKeyboardLift'
import { MessageSelectionContext, useIsSelectionActive } from '../components/messageSelection'
import { useGradientSlider } from '../components/useGradientSlider'
import { ListMessageGesturesView, useListMessageGestures } from '../gestures/listMessageGestures'
import { useIsKeyboardVisible } from '../hooks/useIsKeyboardVisible'
import { useTheme, useThemedStyles } from '../hooks/useTheme'
import { IMessage } from '../Models'
import stylesCommon from '../styles'
import { TypingIndicatorListAnimationContext } from '../TypingIndicator'
import { DayAnimated } from './components/DayAnimated'
import { ScrollToBottomButton } from './components/ScrollToBottomButton'
import { useListState } from './listState'
import { listCellTransition } from './listTransitions'
import { PageDownReturnContext } from './pageDownReturn'
import { MessageRowConfigContext, RowTargetsContext } from './rowConfig'
import { MessageRowStore, MessageRowStoreContext } from './rowStore'
import styles, { createThemedStyles } from './styles'
import { MessagesContainerProps, DaysPositions } from './types'
import { useCellLayouts } from './useCellLayouts'
import { useChained } from './useChained'
import { useDaysPositions } from './useDaysPositions'
import { useDrawDistanceVersion } from './useDrawDistanceVersion'
import { useEarlierHistory, useIsNearTop } from './useEarlierHistory'
import { useGradientWindow } from './useGradientWindow'
import { useListChrome } from './useListChrome'
import { useListMetrics, useRowsHeight } from './useListMetrics'
import { useMessageRows } from './useMessageRows'
import { usePageDownUnread } from './usePageDownUnread'
import { useScrollActivity } from './useScrollActivity'
import { useScrollToBottom } from './useScrollToBottom'
import { useTapToClosePanels } from './useTapToClosePanels'
import { useViewabilityPairs } from './viewability'

/** How long after a message comes in at the end the follow may animate (see `followEnd`). */
const ARRIVAL_FOLLOW_MS = 1000
const STILL_FOLLOW = { animated: false }

export * from './types'

export const MessagesContainer = <TMessage extends IMessage>(props: MessagesContainerProps<TMessage>) => {
  const {
    messages = [],
    user,
    isInverted = true,
    listProps,
    isScrollToBottomEnabled = true,
    isScrollToBottomBadgeEnabled = true,
    isLocatingMessage = false,
    // How far to scroll before the scroll-to-bottom button comes up.
    scrollToBottomOffset = 100,
    isAlignedTop = false,
    scrollToBottomStyle,
    scrollToBottomContentStyle,
    loadEarlierMessagesProps,
    forwardRef,
    scrollToBottomComponent: scrollToBottomComponentProp,
    renderDay: renderDayProp,
    isDayAnimationEnabled = true,
  } = props

  const themedStyles = useThemedStyles(createThemedStyles)
  const theme = useTheme()

  // `'auto'` is the only mode that cares about the keyboard, so the other two never
  // subscribe - and never re-render the whole list when the keyboard moves.
  const isKeyboardVisible = useIsKeyboardVisible(isAlignedTop === 'auto')

  const isTopAligned = isAlignedTop === 'auto'
    ? !isKeyboardVisible
    : isAlignedTop === true
  // The list renders oldest first, top to bottom, and a conversation shorter than the list sits
  // at its bottom - unless `isAlignedTop` says otherwise.
  const alignItemsAtEnd = !isTopAligned

  const {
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
  } = useListMetrics(listProps)
  const listState = useListState(forwardRef)
  const { cellLayout, onItemSizeChanged, layoutVersion, relistenCells } = useCellLayouts(listState, isListLaidOut)

  const daysPositions = useSharedValue<DaysPositions>({})
  // The date (createdAt ms) the floating day header is currently rendering. Used to
  // keep the inline separator visible until the header's text has caught up, hiding
  // the 1-frame JS-thread lag of the header on each day change.
  const floatingRenderedDate = useSharedValue<number | undefined>(undefined)
  const {
    isScrollActive,
    floatingDayOpacity,
    onScrollBeginDrag,
    onScrollEndDrag,
    onMomentumScrollBegin,
    onMomentumScrollEnd,
  } = useScrollActivity()

  const isScreenGradient = !!theme.bubble.outgoingGradient && theme.bubble.outgoingGradient.length > 1 &&
    theme.bubble.outgoingGradientMode !== 'bubble'
  const isWindowGradient = isScreenGradient && theme.bubble.outgoingGradientMode === 'window'
  const { ref: gradientRef, onLayout: onGradientLayout, frame: gradientFrame } = useGradientWindow(isWindowGradient)
  const windowFrame = isWindowGradient ? gradientFrame : undefined
  const gradientSlider = useGradientSlider(scrolledY, listHeight, false, layoutVersion, windowFrame)
  const gradientStore = useMemo((): BubbleGradientStore | null => isScreenGradient
    ? { scrolledY, listHeight, cellLayout, isInverted: false, windowFrame, slider: gradientSlider }
    : null
  , [isScreenGradient, scrolledY, listHeight, cellLayout, windowFrame, gradientSlider])

  const { ListHeaderComponent, ListFooterComponent, renderChatEmpty, onStartReached: loadEarlier } = useListChrome(props)
  const isNearTop = useIsNearTop(scrollOffset, listHeight)
  useEarlierHistory({
    loadEarlier,
    isNearTop,
    isAvailable: !!loadEarlierMessagesProps?.isAvailable && !!loadEarlierMessagesProps.isInfiniteScrollEnabled,
    isLoading: !!loadEarlierMessagesProps?.isLoading,
    isSettled: isLayoutAnimated,
    messageCount: messages?.length ?? 0,
  })


  // In a chat, the list keeps its size as the keyboard comes and goes and is padded by it from
  // inside (see `ChatKeyboard`).
  const keyboard = useChatKeyboard()

  const ListEngine = keyboard ? KeyboardAwareLegendList : AnimatedLegendList

  const pageDownReturn = useContext(PageDownReturnContext)
  const {
    scrollToBottomOpacity,
    isScrollToBottomVisible,
    isScrollToBottomShown,
    isShownByScroll,
    distanceFromNewestSV,
    handleScrollToBottomPress,
  } = useScrollToBottom({
    forwardRef,
    scrollOffset,
    contentHeight,
    listHeight,
    keyboardLift: keyboard?.lift,
    scrollToBottomOffset,
    pageDownReturn,
  })

  const { rowStore, orderedData, initialScroll, listKey, endOpening, rowConfig, rowTargets, renderItem, keyExtractor } = useMessageRows(props, {
    scrolledY,
    daysPositions,
    listHeight,
    floatingRenderedDate,
    floatingDayOpacity,
  })
  // The list started over (`listKey`): it settles again, and its rows' positions are the new list's.
  const [settlingKey, setSettlingKey] = useState(listKey)
  if (settlingKey !== listKey) {
    setSettlingKey(listKey)
    restartSettling()
  }
  useEffect(() => {
    if (listKey !== 'first')
      relistenCells()
  }, [listKey, relistenCells])

  const { unreadCount, markRowsSeen } = usePageDownUnread({
    messages,
    isInverted,
    userId: user?._id,
    isScrollToBottomEnabled,
    isScrollToBottomBadgeEnabled,
    isScrollToBottomVisible,
    distanceFromNewestSV,
    isShownByScroll,
    isScrollToBottomShown,
    listState,
    pageDownReturn,
  })

  const viewabilityPairs = useViewabilityPairs(listProps, markRowsSeen)

  useDaysPositions({
    messages,
    isInverted,
    isListLaidOut,
    isDayAnimationEnabled,
    listState,
    daysPositions,
    rowStore,
  })

  useRowsHeight(isListLaidOut, listState, rowsHeight, orderedData)

  const { onListTouchStart, onListTouchEnd } = useTapToClosePanels()

  // One swipe, long press and tap for every message (see `useListMessageGestures`).
  const isSelecting = useIsSelectionActive(useContext(MessageSelectionContext))
  const swipe = props.reply?.swipe
  const listGestures = useListMessageGestures({
    isSwipeEnabled: swipe?.isEnabled ?? false,
    direction: swipe?.direction ?? 'left',
    isTapEnabled: !!(props as { onPressMessage?: unknown }).onPressMessage,
    isEnabled: !isSelecting,
  })

  // The list's own handlers run first, then the app's from `listProps` (they used to be dropped).
  // A drag ends the chat's opening (see `useMessageRows`).
  const handleOwnBeginDrag = useCallback<NonNullable<typeof onScrollBeginDrag>>((...args) => {
    endOpening()
    onScrollBeginDrag?.(...args)
  }, [endOpening, onScrollBeginDrag])
  const handleScrollBeginDrag = useChained(handleOwnBeginDrag, listProps?.onScrollBeginDrag)
  const handleScrollEndDrag = useChained(onScrollEndDrag, listProps?.onScrollEndDrag)
  const handleMomentumScrollBegin = useChained(onMomentumScrollBegin, listProps?.onMomentumScrollBegin)
  const handleMomentumScrollEnd = useChained(onMomentumScrollEnd, listProps?.onMomentumScrollEnd)
  const handleContentSizeChange = useChained(onContentSizeChange, listProps?.onContentSizeChange)
  const handleItemSizeChanged = useChained(onItemSizeChanged, listProps?.onItemSizeChanged)
  const handleMetricsChange = useChained(onMetricsChange, listProps?.onMetricsChange)
  // The app's padding goes on top of the list's own, rather than in its place.
  const listContentStyle = listProps?.contentContainerStyle
  // With the keyboard handled, a conversation shorter than the list is held at its bottom by
  // laying the content out at least as tall as the list, not by the space the list puts above
  // the rows: that space is the list's height less the keyboard's padding, which it takes up as
  // the keyboard starts opening and gives back only once the keyboard has closed, so a short chat
  // lagged the closing keyboard and dropped by it at the end. The list's own height never changes
  // with the keyboard, so the keyboard only scrolls the list.
  // The minimum also tells the list how tall its content is; it comes from the measured height, a
  // render late, so the content grows to the list in the same layout as well: when the list grew
  // (the composer losing its editing banner with the keyboard up), Android otherwise clamped the
  // scroll to the shorter content meanwhile and kept it there, the newest message sliding under
  // the composer.
  const contentMinHeight = keyboard && alignItemsAtEnd && listLayoutHeight > 0 ? listLayoutHeight : undefined
  const contentContainerStyle = useMemo(
    () => [styles.messagesContainer, listContentStyle, contentMinHeight !== undefined && [styles.grownContent, { minHeight: contentMinHeight }]],
    [listContentStyle, contentMinHeight]
  )

  // Memoized, so a render of the container that leaves the list's inputs alone - a status
  // change or a reaction, which keep the data's identity - does not walk the list's rows.
  const keyboardOffset = keyboard?.offset
  const keyboardEndAdjustment = keyboard?.endAdjustment
  const keyboardFreeze = keyboard?.freeze
  const isTradingKeyboard = !!keyboard?.isTrading
  const isEmpty = orderedData.length === 0
  // The follow animates only for a message coming in at the end, which rises into view. Anything
  // else that moves the end - older history put in above (a page loaded as the chat opens), rows
  // growing as they are measured or their images load - keeps the list at its newest message
  // without a scroll: animated, it played as the chat showing older history and rolling back down.
  // Decided when a follow starts, so the window covers the new message's own rows being measured.
  const lastKey = isEmpty ? undefined : keyExtractor(orderedData[orderedData.length - 1])
  const [arrival, setArrival] = useState({ lastKey, isArriving: false })
  if (arrival.lastKey !== lastKey)
    setArrival({ lastKey, isArriving: arrival.lastKey !== undefined && lastKey !== undefined })
  useEffect(() => {
    if (!arrival.isArriving)
      return
    const timer = setTimeout(() => setArrival(current => ({ ...current, isArriving: false })), ARRIVAL_FOLLOW_MS)
    return () => clearTimeout(timer)
  }, [arrival])
  const followEnd = arrival.isArriving ? maintainScrollAtEnd : STILL_FOLLOW
  // Legend List says it is ready once it has laid out its rows, which an empty list never does: it
  // is ready once the list itself is laid out, or a screen waiting on it waits for good.
  const onReady = listProps?.onReady
  const hasSaidEmptyReady = useRef(false)
  useEffect(() => {
    if (!isEmpty || !isListLaidOut || hasSaidEmptyReady.current)
      return
    hasSaidEmptyReady.current = true
    onReady?.()
  }, [isEmpty, isListLaidOut, onReady])
  const dataVersion = useDrawDistanceVersion(listProps?.drawDistance, listProps?.dataVersion)
  const listEngine = useMemo(() => (
    <ListEngine
      key={listKey}
      ref={forwardRef}
      // Telegram's way: the newest messages come up with the keyboard wherever the list is
      // scrolled, as they did when the list shrank.
      {...(keyboardOffset !== undefined && {
        keyboardOffset,
        // An empty chat is not lifted: lifted with nothing in it, Legend List never worked out that
        // its first message is on screen and left it hidden, until the chat was opened again. Sent,
        // that message is scrolled to above the keyboard (see `useSendScroll`).
        keyboardLiftBehavior: isEmpty ? 'never' as const : 'always' as const,
        contentInsetEndAdjustment: keyboardEndAdjustment,
        // Held still while the keyboard leaves for a composer's panel (`ChatKeyboard.replaceKeyboard`).
        freeze: keyboardFreeze,
      })}
      keyExtractor={keyExtractor}
      data={orderedData}
      renderItem={renderItem}
      estimatedItemSize={64}
      // Oldest first, top to bottom: no inverted list, no flipped rows.
      alignItemsAtEnd={alignItemsAtEnd}
      {...initialScroll}
      // Off while the keyboard is traded for a composer's panel (`ChatKeyboard.isTrading`), and while
      // the app loads the history of a message it is going to (`isLocatingMessage`).
      maintainScrollAtEnd={isTradingKeyboard || isLocatingMessage ? undefined : followEnd}
      maintainVisibleContentPosition
      // Rows that move (a message arriving, a row growing a reaction, the typing bubble
      // coming or going) slide to their new place instead of jumping there.
      itemLayoutAnimation={isLayoutAnimated ? listCellTransition : undefined}
      sharedValues={sharedValues}
      // The scroll view itself, whose scroll events also carry its content height (`useListMetrics`).
      refScrollView={scrollViewRef}
      style={stylesCommon.fill}
      ListEmptyComponent={renderChatEmpty}
      ListHeaderComponent={ListHeaderComponent}
      ListFooterComponent={ListFooterComponent}
      keyboardDismissMode='interactive'
      keyboardShouldPersistTaps='handled'
      // Rows hold state (players, animations) that must not move to another message. Said
      // explicitly: Legend List warns in development when it is left to its default.
      recycleItems={false}
      {...listProps}
      dataVersion={dataVersion}
      contentContainerStyle={contentContainerStyle}
      onScrollBeginDrag={handleScrollBeginDrag}
      onScrollEndDrag={handleScrollEndDrag}
      onMomentumScrollBegin={handleMomentumScrollBegin}
      onMomentumScrollEnd={handleMomentumScrollEnd}
      onContentSizeChange={handleContentSizeChange}
      onItemSizeChanged={handleItemSizeChanged}
      onMetricsChange={handleMetricsChange}
      onViewableItemsChanged={undefined}
      viewabilityConfig={undefined}
      viewabilityConfigCallbackPairs={viewabilityPairs}
      onLayout={onLayoutList}
    />
  ), [ListEngine, listKey, keyboardOffset, keyboardEndAdjustment, keyboardFreeze, isTradingKeyboard, isLocatingMessage, isEmpty, forwardRef, keyExtractor, orderedData, renderItem, alignItemsAtEnd, isLayoutAnimated, initialScroll, followEnd, sharedValues, scrollViewRef, renderChatEmpty, ListHeaderComponent, ListFooterComponent, listProps, contentContainerStyle, handleScrollBeginDrag, handleScrollEndDrag, handleMomentumScrollBegin, handleMomentumScrollEnd, handleContentSizeChange, handleItemSizeChanged, handleMetricsChange, viewabilityPairs, onLayoutList, dataVersion])

  const list = (
    <View
      ref={gradientRef}
      onLayout={isWindowGradient ? onGradientLayout : undefined}
      collapsable={isWindowGradient ? false : undefined}
      style={[styles.contentContainerStyle, themedStyles.root, stylesCommon.fill]}
      onTouchStart={onListTouchStart}
      onTouchEnd={onListTouchEnd}
    >
      {Platform.OS === 'web'
        ? listEngine
        : <ListMessageGesturesView gesture={listGestures.gesture} context={listGestures.context}>{listEngine}</ListMessageGesturesView>}
      {/* Over the list's bottom, which the keyboard now covers: it rides up with the composer. */}
      <ChatKeyboardLift style={StyleSheet.absoluteFill}>
        <ScrollToBottomButton
          isEnabled={isScrollToBottomEnabled}
          isVisible={isScrollToBottomVisible}
          opacity={scrollToBottomOpacity}
          unreadCount={unreadCount}
          onPress={handleScrollToBottomPress}
          style={scrollToBottomStyle}
          contentStyle={scrollToBottomContentStyle}
          scrollToBottomComponent={scrollToBottomComponentProp}
        />
      </ChatKeyboardLift>
      {isDayAnimationEnabled && (
        <DayAnimated
          scrolledY={scrolledY}
          daysPositions={daysPositions}
          listHeight={listHeight}
          isScrollActive={isScrollActive}
          floatingRenderedDate={floatingRenderedDate}
          opacity={floatingDayOpacity}
          renderDay={renderDayProp}
          isLoading={loadEarlierMessagesProps?.isLoading ?? false}
          dateFormat={props.dateFormat}
          dateFormatCalendar={props.dateFormatCalendar}
        />
      )}
    </View>
  )

  const animatedList = (
    <TypingIndicatorListAnimationContext.Provider value>
      {list}
    </TypingIndicatorListAnimationContext.Provider>
  )

  // Always mounted, with `null` outside the screen-gradient theme: wrapping the list only in
  // that theme moved it in the tree whenever the color scheme flipped, and React remounted
  // the whole list - back at the newest message, wherever the user had scrolled.
  return (
    <BubbleGradientContext.Provider value={gradientStore}>
      <MessageRowStoreContext.Provider value={rowStore as unknown as MessageRowStore}>
        <MessageRowConfigContext.Provider value={rowConfig}>
          <RowTargetsContext.Provider value={rowTargets}>
            {animatedList}
          </RowTargetsContext.Provider>
        </MessageRowConfigContext.Provider>
      </MessageRowStoreContext.Provider>
    </BubbleGradientContext.Provider>
  )
}
