import React, { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react'
import { View } from 'react-native'
import { GestureDetector, useCompetingGestures, useExclusiveGestures, useLongPressGesture, usePanGesture, useTapGesture } from 'react-native-gesture-handler'
import { AnimatedRef, Easing, measure, runOnJS, runOnUI, SharedValue, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated'

import { impactHaptic } from '../components/haptics'
import { PRESS_HOLD_MS } from '../components/messagePress'
import { createKeyedStore, useKeyedValue } from '../store'
import stylesCommon from '../styles'

/** The drag starts once the finger has moved 0.4cm sideways, about 25pt. */
export const SWIPE_START = 25
/** A mostly-sideways drag: past 9pt up or down first, the list scrolls instead. */
export const SWIPE_FAIL_Y = 9
/** The row follows the finger 1:1, up to 80pt. */
export const SWIPE_MAX = 80
/** Past 50pt a release replies, and crossing it ticks. */
export const SWIPE_REPLY_THRESHOLD = 50
/** The arrow appears once the row has moved 20pt, and fills over the next 30pt. */
export const ICON_APPEAR = 20
export const ICON_FILL = 30
/** The row slides back over 180ms on a decelerate curve. */
export const RETURN = { duration: 180, easing: Easing.out(Easing.quad) }
// AndroidX springs are stiffness + damping ratio on unit mass; Reanimated takes the damping
// coefficient, `2 * ratio * sqrt(stiffness)`.
const androidSpring = (stiffness: number, dampingRatio: number) => ({
  mass: 1,
  stiffness,
  damping: 2 * dampingRatio * Math.sqrt(stiffness),
})
/** The arrow's appearance: stiffness 1500, no bounce. */
export const APPEAR_SPRING = androidSpring(1500, 1)
/** The arrow's fill: stiffness 400, damping ratio 0.5 (medium bounce). */
export const FILL_SPRING = androidSpring(400, 0.5)
/** The outer ring: stiffness 200, no bounce. */
export const OUTER_RING_SPRING = androidSpring(200, 1)

/** What a message row hands the list for a swipe on it. */
export interface SwipeTarget {
  onReply: () => void
  /** `false` while the chat is selecting messages. */
  isEnabled: boolean
}

/** What a bubble hands the list for a long press or a tap on it. */
export interface PressTarget {
  /** Measure the bubble now: the menu opens beside it. */
  measure: () => void
  /** The long press fired; the finger's window coordinates. */
  open: (touchX?: number, touchY?: number) => void
  /** A tap, when the app handles one. */
  press?: () => void
}

interface Entry {
  /** The row's view, measured to find the row a swipe is on. */
  row?: AnimatedRef<View>
  /** The bubble's touch surface (the bubble's line, beside it included), for a long press or a tap. */
  surface?: AnimatedRef<View>
  swipe?: SwipeTarget
  press?: PressTarget
}

/**
 * The rows' handlers by row key, and which row a swipe is moving. Rows register here instead of
 * mounting gestures of their own; only the row being swiped re-renders when a swipe starts or ends.
 */
export class MessageGestureTargets {
  private entries = new Map<string, Entry>()
  /**
   * The row being swiped, by key, and nothing else: a row reads only its own key, so a swipe wakes
   * two rows, not all. Written only by `setActiveSwipe`, which keeps it to one key at most.
   */
  readonly swiped = createKeyedStore<string, true>()

  set<K extends keyof Entry> (key: string, kind: K, target: Entry[K]) {
    const entry = this.entries.get(key) ?? {}
    entry[kind] = target
    this.entries.set(key, entry)
    return () => {
      const current = this.entries.get(key)
      if (current?.[kind] !== target)
        return
      delete current[kind]
      if (!current.row && !current.surface && !current.swipe && !current.press)
        this.entries.delete(key)
    }
  }

  get (key: string | null | undefined): Entry | undefined {
    return key == null ? undefined : this.entries.get(key)
  }

  /** The mounted rows' keys and their views of `kind`. */
  views (kind: 'row' | 'surface') {
    const keys: string[] = []
    const views: AnimatedRef<View>[] = []
    this.entries.forEach((entry, key) => {
      const view = entry[kind]
      if (view) {
        keys.push(key)
        views.push(view)
      }
    })
    return { keys, views }
  }

  getActiveSwipe = (): string | null => this.swiped.keys()[0] ?? null

  /** The row a long press went down on, from when it begins until the next one. */
  private pressed: string | null = null
  getPressed = () => this.pressed
  setPressed (key: string | null) {
    this.pressed = key
  }

  /** Only the latest row lookup answers: an older one finishing later is dropped. */
  private lookup = 0
  private pendingLookup: ((key: string | null) => void) | null = null
  startLookup (then: (key: string | null) => void) {
    this.lookup += 1
    this.pendingLookup = then
    return this.lookup
  }

  answerLookup = (id: number, key: string | null) => {
    const then = this.pendingLookup
    if (id !== this.lookup || !then)
      return
    this.pendingLookup = null
    then(key)
  }

  setActiveSwipe (key: string | null) {
    const active = this.getActiveSwipe()
    if (key === active)
      return
    if (active !== null)
      this.swiped.delete(active)
    if (key !== null)
      this.swiped.set(key, true)
  }
}

/** What the list's rows read: the targets, and the one swipe's shared values and row style. */
export interface ListMessageGestures {
  targets: MessageGestureTargets
  direction: 'left' | 'right'
  offset: SharedValue<number>
  iconScale: SharedValue<number>
  filled: SharedValue<number>
  outerRing: SharedValue<number>
  /** The swiped row's style: only that row carries it. */
  rowStyle: ReturnType<typeof useAnimatedStyle>
}

export const ListMessageGesturesContext = createContext<ListMessageGestures | null>(null)

export const useListMessageGesturesContext = () => useContext(ListMessageGesturesContext)

interface Options {
  /** Swipe-to-reply is on for the chat. */
  isSwipeEnabled: boolean
  direction: 'left' | 'right'
  /** The app handles a tap on a message. */
  isTapEnabled: boolean
  /** `false` while the chat is selecting messages: a tap there checks a row instead. */
  isEnabled: boolean
}

/**
 * One swipe, one long press and one tap for the whole list, instead of a set per message: a row
 * with its own gesture detector, pan, shared values and animated style cost about a third of the
 * time a row took to render, and a page of history inserted at once held the JS thread long
 * enough for a fast fling to outrun it (blank frames). The list finds the row under the finger
 * when a gesture starts - measuring the mounted rows on the UI thread, where their places include
 * the keyboard's lift and the list's header and padding - and calls the handlers that row
 * registered.
 */
export function useListMessageGestures ({ isSwipeEnabled, direction, isTapEnabled, isEnabled }: Options) {
  // The gesture's callbacks must stay inline in the hooks' configs: compiled, they are hoisted
  // into memo blocks, where the worklets plugin no longer finds them.
  'use no memo'
  const [targets] = useState(() => new MessageGestureTargets())
  const sign = direction === 'left' ? -1 : 1

  const offset = useSharedValue(0)
  const isPast = useSharedValue(false)
  const isIconShown = useSharedValue(false)
  const iconScale = useSharedValue(0)
  const filled = useSharedValue(0)
  const outerRing = useSharedValue(0)

  // The row under a window point, measured on the UI thread, then `then` on JS.
  const findRow = (kind: 'row' | 'surface', pageY: number, then: (key: string | null) => void) => {
    const id = targets.startLookup(then)
    const { keys, views } = targets.views(kind)
    const answer = targets.answerLookup
    runOnUI(() => {
      'worklet'
      for (let index = 0; index < views.length; index++) {
        const frame = measure(views[index])
        if (frame && pageY >= frame.pageY && pageY < frame.pageY + frame.height) {
          runOnJS(answer)(id, keys[index])
          return
        }
      }
      runOnJS(answer)(id, null)
    })()
  }

  const startSwipe = (pageY: number) => findRow('row', pageY, key => {
    targets.setActiveSwipe(key && targets.get(key)?.swipe?.isEnabled ? key : null)
  })
  const crossThreshold = (past: boolean) => {
    if (past && targets.getActiveSwipe() !== null)
      impactHaptic('Light')
  }
  const releaseSwipe = (past: boolean) => {
    const target = targets.get(targets.getActiveSwipe())?.swipe
    if (past && target?.isEnabled)
      target.onReply()
  }
  const endSwipe = () => targets.setActiveSwipe(null)

  const beginPress = (pageY: number) => {
    targets.setPressed(null)
    findRow('surface', pageY, key => {
      targets.setPressed(key)
      targets.get(key)?.press?.measure()
    })
  }
  const openPress = (x: number, y: number) => targets.get(targets.getPressed())?.press?.open(x, y)
  const tap = (pageY: number) => findRow('surface', pageY, key => targets.get(key)?.press?.press?.())

  const pan = usePanGesture({
    testID: 'swipe-to-reply',
    enabled: isEnabled && isSwipeEnabled,
    activeOffsetX: sign < 0
      ? [-SWIPE_START, Number.MAX_SAFE_INTEGER]
      : [-Number.MAX_SAFE_INTEGER, SWIPE_START],
    failOffsetY: [-SWIPE_FAIL_Y, SWIPE_FAIL_Y],
    onActivate: event => {
      'worklet'
      // Where the finger went down: the list has not moved since, or this would not have activated.
      runOnJS(startSwipe)(event.absoluteY - event.translationY)
    },
    onUpdate: event => {
      'worklet'
      // Counted from where the drag took over, so the row does not jump when it starts.
      const travelled = event.translationX * sign - SWIPE_START
      const distance = Math.min(SWIPE_MAX, Math.max(0, travelled))
      // Only on a change: reassigning every frame would cancel a running spring.
      const shouldShowIcon = distance >= ICON_APPEAR
      if (shouldShowIcon !== isIconShown.value) {
        isIconShown.value = shouldShowIcon
        iconScale.value = withSpring(shouldShowIcon ? 1 : 0, APPEAR_SPRING)
      }
      offset.value = distance * sign

      const past = distance >= SWIPE_REPLY_THRESHOLD
      if (past !== isPast.value) {
        isPast.value = past
        if (past) {
          // The full circle pops, bouncing back to size.
          iconScale.value = 1.25
          iconScale.value = withSpring(1, FILL_SPRING)
          filled.value = withSpring(1, FILL_SPRING)
          outerRing.value = 0
          outerRing.value = withSpring(1, OUTER_RING_SPRING)
        } else {
          filled.value = withTiming(0, RETURN)
        }
        runOnJS(crossThreshold)(past)
      }
    },
    onDeactivate: event => {
      'worklet'
      runOnJS(releaseSwipe)(!event.canceled && isPast.value)
    },
    onFinalize: () => {
      'worklet'
      isPast.value = false
      isIconShown.value = false
      offset.value = withTiming(0, RETURN, isFinished => {
        if (isFinished)
          runOnJS(endSwipe)()
      })
      iconScale.value = withTiming(0, RETURN)
      filled.value = withTiming(0, RETURN)
    },
  })

  // The message neither shrinks nor lifts: the menu opens where the finger is.
  const longPress = useLongPressGesture({
    testID: 'message-long-press',
    enabled: isEnabled,
    minDuration: PRESS_HOLD_MS,
    // Keep the bubble's own controls (links, media, buttons) receiving their touches.
    cancelsTouchesInView: false,
    onBegin: event => {
      'worklet'
      runOnJS(beginPress)(event.absoluteY)
    },
    onActivate: event => {
      'worklet'
      runOnJS(openPress)(event.absoluteX, event.absoluteY)
    },
  })

  const tapGesture = useTapGesture({
    // Only when the app handles a tap: otherwise it would compete with the bubble's own controls.
    enabled: isEnabled && isTapEnabled,
    cancelsTouchesInView: false,
    onDeactivate: event => {
      'worklet'
      if (!event.canceled)
        runOnJS(tap)(event.absoluteY)
    },
  })

  const gesture = useCompetingGestures(pan, useExclusiveGestures(longPress, tapGesture))

  const rowStyle = useAnimatedStyle(() => ({ transform: [{ translateX: offset.value }] }))

  const context = useMemo<ListMessageGestures>(
    () => ({ targets, direction, offset, iconScale, filled, outerRing, rowStyle }),
    [targets, direction, offset, iconScale, filled, outerRing, rowStyle]
  )

  return { gesture, context }
}

/** The list, under the list's gestures, with the context its rows register through. */
export function ListMessageGesturesView ({ gesture, context, children }: {
  gesture: ReturnType<typeof useListMessageGestures>['gesture']
  context: ListMessageGestures
  children: React.ReactNode
}) {
  return (
    <ListMessageGesturesContext.Provider value={context}>
      <GestureDetector gesture={gesture}>
        <View style={stylesCommon.fill}>{children}</View>
      </GestureDetector>
    </ListMessageGesturesContext.Provider>
  )
}

/** Register `target` for the row `key` while it is mounted. */
export function useGestureTarget<K extends keyof Entry> (gestures: ListMessageGestures | null, key: string | undefined, kind: K, target: Entry[K] | undefined) {
  useLayoutEffect(() => {
    if (!gestures || key === undefined || !target)
      return
    return gestures.targets.set(key, kind, target as never)
  }, [gestures, key, kind, target])
}

/** Whether the row `key` is the one being swiped; re-renders only when that flips. */
export function useIsSwipedRow (gestures: ListMessageGestures, key: string) {
  return useKeyedValue(gestures.targets.swiped, key) === true
}

