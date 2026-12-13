import { useEffect } from 'react'
import { AnimatedRef, SharedValue, useEvent } from 'react-native-reanimated'

type ScrollEvent = { contentSize: { height: number } }
type Registrable = { workletEventHandler: { registerForEvents: (tag: number) => void, unregisterFromEvents: (tag: number) => void } }

/**
 * Keeps `contentHeight` at the scroll view's content height as each of its scroll events reports it,
 * on the UI thread, with the scroll offset of the same event (as Reanimated's `useScrollOffset`
 * keeps the offset). Earlier history put above the rows moves the scroll by its height at once
 * (the list keeps what is on screen in place); the content height reached the UI thread a few
 * frames later, through JS, and for those frames everything measured from the rows' top (the
 * gradient bubbles, the day header) was the new history's height off: every bubble the colour of
 * the gradient's top.
 */
export function useScrollContentHeight (scrollViewRef: AnimatedRef<any>, contentHeight: SharedValue<number>) {
  const handler = useEvent<ScrollEvent>(event => {
    'worklet'
    if (event.contentSize.height > 0)
      contentHeight.set(event.contentSize.height)
  }, ['onScroll', 'onScrollBeginDrag', 'onScrollEndDrag', 'onMomentumScrollBegin', 'onMomentumScrollEnd']) as unknown as Registrable

  useEffect(() => {
    // Reanimated's Jest mock gives refs no `observe` and handlers no native registration.
    if (typeof scrollViewRef.observe !== 'function' || !handler.workletEventHandler)
      return
    return scrollViewRef.observe(tag => {
      if (typeof tag !== 'number')
        return
      handler.workletEventHandler.registerForEvents(tag)
      return () => handler.workletEventHandler.unregisterFromEvents(tag)
    })
  }, [scrollViewRef, handler])
}
