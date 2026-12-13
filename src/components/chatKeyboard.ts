import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { Platform } from 'react-native'
import { KeyboardController, useKeyboardHandler, type NativeEvent } from 'react-native-keyboard-controller'
import {
  Easing,
  SharedValue,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useDerivedValue,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated'

/**
 * How the chat keeps clear of the keyboard. The list keeps its size and is padded by the keyboard
 * from inside (`KeyboardAwareLegendList`), and the composer, with whatever floats at the list's
 * bottom, rides up on the keyboard by `lift`.
 *
 * The chat used to shrink instead, inside a `KeyboardAvoidingView`: it moved with the keyboard and
 * gave the list its new height once the keyboard stopped. The list's top edge then came down by
 * the keyboard's height in one frame and its scroll followed a frame later, so every keyboard
 * opening ended with the messages jumping down and back up.
 */
export interface ChatKeyboard {
  /**
   * How far the composer is lifted: by the keyboard, following it frame by frame, or by a panel the
   * composer shows in the keyboard's place (`panelSpace`), whichever reaches higher.
   */
  lift: SharedValue<number>
  /**
   * How far a panel the composer shows in the keyboard's place (an app's emoji or attachment panel)
   * reaches up, set by the composer as the panel comes and goes. The composer then stands at the
   * higher of the panel and the keyboard, and the list is padded by the panel as by the keyboard,
   * which keeps its end on the composer frame by frame, rather than shrunk under it: a list shrunk
   * by the panel followed its newest message back with an animated scroll, so the messages dropped
   * under the composer and slid back up. Drawn by the composer below itself, out of the chat's
   * layout. 0 without a panel.
   */
  panelSpace: SharedValue<number>
  /**
   * The part of the keyboard below the chat's bottom edge, which the chat never has under it. Taken
   * in step with the keyboard's progress, as `KeyboardChatScrollView`'s `offset` is.
   */
  offset: number
  /**
   * Less the space the composer keeps below itself for the home indicator, which the keyboard
   * covers: the list's end padding is adjusted by it (`contentInsetEndAdjustment`). Plus the part
   * of a composer's panel above the keyboard (`panelSpace`).
   */
  endAdjustment: SharedValue<number>
  /**
   * The list holds still, its padding and scroll left as they are, while the keyboard leaves for a
   * panel (`replaceKeyboard`). Given to the list (`KeyboardAwareLegendList`'s `freeze`).
   */
  freeze: SharedValue<boolean>
  /**
   * The height of the panel the composer shows, set by the composer; 0 when it is not known yet or
   * no panel is up. Where `panelSpace` settles once the keyboard the panel replaced is gone.
   */
  panelHeight: SharedValue<number>
  /**
   * The composer puts a panel in the place of the keyboard, which is up. The chat holds still while
   * the keyboard goes: the composer stays at the keyboard's height, the panel under it (`panelSpace`
   * takes the keyboard's reach at once), and the list is frozen. Once the keyboard is gone the list
   * takes the panel's padding in place of the keyboard's and thaws, and the composer then moves to
   * the panel's height (`panelHeight`), the list following frame by frame.
   *
   * Otherwise the list took the keyboard's leaving at once, in one animation of its own, while the
   * panel's part of its padding came in frame by frame: each change scrolled it mid-animation, and
   * it ended wherever that left it, the newest message under the composer or older ones in view.
   *
   * `dismiss` is called to close the keyboard once the chat holds. Returns false, calling nothing,
   * when the keyboard is not up; true without anything new while the chat already holds.
   */
  replaceKeyboard: (dismiss: () => void) => boolean
  /**
   * The keyboard is about to come in the place of the composer's panel, which is up. The list takes
   * the keyboard's padding in place of the panel's while frozen, so the keyboard then moves it in
   * one animation of its own, as from nothing; the composer rises with it, from the panel's height
   * to the keyboard's. `focus` is called to bring the keyboard up once the list is ready. Returns
   * false, calling nothing, when no panel is up; true without anything new while it is underway.
   *
   * Otherwise the panel's part of the list's padding went frame by frame as the keyboard came, each
   * change a scroll in the middle of the keyboard's own: the list looked right, but the next time the
   * keyboard went it ended away from its end.
   */
  replacePanel: (focus?: () => void) => boolean
  /**
   * While the list trades the keyboard's padding for a panel's or back: the list's own keeping to
   * its end (`maintainScrollAtEnd`) is off meanwhile. From the keyboard gone under a panel
   * (`replaceKeyboard`) until the composer stands at the panel's height, and from `replacePanel`
   * until the keyboard is up. When the list takes the panel's padding in place of the keyboard's,
   * its padding grows for a frame and comes back; with the keyboard gone, the list took each change
   * for a reason to scroll to its end, animated, and ended away from it. Turned on before the
   * keyboard moves, its render broke the list's hold on its place.
   */
  isTrading: boolean
}

// The composer's move from the keyboard's height to the panel's, once the keyboard is gone: the
// keyboard's own curve and length.
const SETTLE = { duration: 250, easing: Easing.bezier(0.1992, 0.0106, 0.2792, 0.9103) }
// A keyboard that never says it is gone (asked to close, it stayed): the chat holds no longer.
const HOLD_LIMIT_MS = 1000
/**
 * Calls `then` once the chat's list has seen what was just set. The list takes `freeze` (and the
 * padding) through derived values of its own, which follow a frame later: a keyboard sent off in
 * the same frame as the freeze started to move before the list saw it, now and then, and the list
 * jumped to its end without the keyboard.
 */
const afterListSees = (then: () => void) => {
  'worklet'
  let frames = 2
  const next = () => {
    frames -= 1
    if (frames > 0)
      requestAnimationFrame(next)
    else
      then()
  }
  requestAnimationFrame(next)
}
// Long enough for the keyboard to go and the composer to settle; the trade normally ends sooner, as
// the composer settles.
const TRADE_LIMIT_MS = HOLD_LIMIT_MS + 600

export const ChatKeyboardContext = createContext<ChatKeyboard | null>(null)

/**
 * Where the composer says how much space it keeps below itself for the home indicator (see
 * `useComposerBottomInset`); the returned function takes it back. A context of its own, the same
 * for the chat's life, so the composer does not re-render when the keyboard handling changes.
 */
export type ComposerInsets = (inset: number) => () => void

export const ComposerInsetsContext = createContext<ComposerInsets | null>(null)

/** The chat's keyboard handling, or `null` outside a chat, on the web, or with it turned off. */
export const useChatKeyboard = () => useContext(ChatKeyboardContext)

/**
 * The keyboard handling for a chat whose bottom edge is `offset` above the window's. Off on the
 * web, which has no keyboard to keep clear of.
 *
 * The composer's space for the home indicator comes off the lift whole, not in step with the
 * keyboard's progress: the keyboard covers that space from its first frame, so the composer only
 * starts to move once the keyboard reaches its content. A composer that keeps no such space says
 * nothing and is lifted by the whole keyboard.
 */
export function useChatKeyboardValue (offset: number, isEnabled: boolean): { keyboard: ChatKeyboard | null, composerInsets: ComposerInsets } {
  const isOn = isEnabled && Platform.OS !== 'web'
  // Followed frame by frame, as the list's padding is (`KeyboardAwareLegendList`). Not
  // `useReanimatedKeyboardAnimation`: on iOS it takes the keyboard's final height the moment the
  // keyboard starts to move, so the composer stood at its final place while the keyboard was still
  // rising, with a blank gap under it.
  const [opened] = useState(() => KeyboardController.state()?.height ?? 0)
  const height = useSharedValue(opened)
  const progress = useSharedValue(opened > 0 ? 1 : 0)
  const follow = (event: NativeEvent) => {
    'worklet'
    height.set(event.height)
    progress.set(event.progress)
  }
  // While the chat holds for a panel (see `replaceKeyboard`): the keyboard's reach the list keeps
  // its padding for. null otherwise.
  const held = useSharedValue<number | null>(null)
  // While the keyboard comes in a panel's place (see `replacePanel`): the panel's height the
  // composer rises from, and the keyboard's reach it rises to (the panel's until the keyboard says).
  const rising = useSharedValue<number | null>(null)
  const riseTo = useSharedValue(0)
  const freeze = useSharedValue(false)
  const settling = useSharedValue(false)
  const composerInset = useSharedValue(0)
  // The keyboard's reach above the composer's space for the home indicator: below 0 while the
  // keyboard is still within that space.
  const keyboardReach = useDerivedValue(() => Math.max(0, height.value - offset * progress.value) - composerInset.value)
  const panelSpace = useSharedValue(0)
  // As the keyboard comes in a panel's place, the composer goes from the panel's height to the
  // keyboard's in step with the keyboard, as the list's end does, never below the keyboard.
  const lift = useDerivedValue(() => {
    if (!isOn)
      return 0
    if (rising.value !== null)
      return Math.max(0, keyboardReach.value, rising.value + (riseTo.value - rising.value) * progress.value)
    return Math.max(0, keyboardReach.value, panelSpace.value)
  })
  const composerEndAdjustment = useSharedValue(0)
  // The list pads its end by the keyboard plus this: with a panel up, it is padded by the higher of
  // the two, as the composer is lifted. Without one, nothing is added, so the list sees what it
  // always did (its own scroll correction reacts to every change of this value).
  // While the chat holds, the list keeps the keyboard's padding, so the panel's part is taken over
  // the reach it keeps, not over the leaving keyboard.
  // While the keyboard comes in a panel's place, the list is padded as for the keyboard alone.
  const endAdjustment = useDerivedValue(() => composerEndAdjustment.value +
    (isOn && rising.value === null && panelSpace.value > 0 ? Math.max(0, panelSpace.value - (held.value ?? keyboardReach.value)) : 0))
  const panelHeight = useSharedValue(0)
  const [isTrading, setTrading] = useState(false)
  const trades = useRef(0)
  // Each trade renders, even with the list already not keeping to its end: `then` runs after it.
  const [tradeRenders, setTradeRenders] = useState(0)
  const afterTradeRender = useRef<(() => void) | null>(null)
  const endTrade = useCallback(() => setTrading(false), [setTrading])
  // Turns the list's keeping to its end off (`isTrading`), then calls `then` once the list is
  // rendered so. A render in the middle of the keyboard's move broke the list's hold on its place.
  const startTrade = useCallback((then: () => void) => {
    const trade = ++trades.current
    setTimeout(() => {
      if (trades.current === trade)
        setTrading(false)
    }, TRADE_LIMIT_MS)
    afterTradeRender.current = then
    setTrading(true)
    setTradeRenders(count => count + 1)
  }, [trades, afterTradeRender, setTrading, setTradeRenders])
  useEffect(() => {
    const then = afterTradeRender.current
    afterTradeRender.current = null
    then?.()
  }, [tradeRenders, afterTradeRender])
  // The keyboard is gone from under a panel (or did not go in time): the list lets go of its
  // padding for the keyboard, once it no longer keeps to its end.
  const thawing = useSharedValue(false)
  const release = useCallback(() => {
    'worklet'
    thawing.set(false)
    if (held.value === null)
      return
    // The list is still frozen: its padding grows by the panel, below its end, without a scroll.
    held.set(null)
    // Then it thaws and drops the keyboard's padding it kept, so its end stays where it was. Both
    // at once, the list took the padding's growth for a change of its own and scrolled by it.
    afterListSees(() => {
      freeze.set(false)
      settling.set(true)
    })
  }, [thawing, held, freeze, settling])
  const beginThaw = useCallback(() => startTrade(() => runOnUI(release)()), [startTrade, release])
  const thaw = useCallback(() => {
    'worklet'
    if (held.value === null || thawing.value)
      return
    thawing.set(true)
    runOnJS(beginThaw)()
  }, [held, thawing, beginThaw])
  // The keyboard is up in the panel's place: the panel no longer holds the composer.
  const arrive = useCallback(() => {
    'worklet'
    rising.set(null)
    panelSpace.set(0)
    runOnJS(endTrade)()
  }, [rising, panelSpace, endTrade])
  // After `thaw` and `arrive`: the handler's worklets take what they call when made.
  useKeyboardHandler({
    onStart: (event: NativeEvent) => {
      'worklet'
      if (rising.value !== null && event.height > 0)
        riseTo.set(Math.max(0, event.height - offset) - composerInset.get())
    },
    onMove: follow,
    onInteractive: follow,
    onEnd: (event: NativeEvent) => {
      'worklet'
      follow(event)
      thaw()
      if (rising.value !== null)
        arrive()
    },
  }, [])
  // Once thawed, the composer moves from the keyboard's height to the panel's; a panel not measured
  // yet is waited for.
  useAnimatedReaction(
    () => settling.value && !freeze.value && panelHeight.value > 0,
    ready => {
      if (!ready)
        return
      settling.set(false)
      if (panelSpace.value > 0 && panelSpace.value !== panelHeight.value)
        // Cut short by the next change (another trade has begun), it is not this trade's end.
        panelSpace.set(withTiming(panelHeight.value, SETTLE, finished => {
          if (finished)
            runOnJS(endTrade)()
        }))
      else
        runOnJS(endTrade)()
    }
  )
  // Counts the holds and rises: the fallback of one that a newer one has followed does nothing
  // (it let go of the newer one's hold, mid-move, when the user went keyboard, panel, keyboard,
  // panel within its limit).
  const turns = useRef(0)
  const replaceKeyboard = useCallback((dismiss: () => void) => {
    if (!isOn || keyboardReach.get() <= 0)
      return false
    if (held.get() !== null)
      return true
    runOnUI(() => {
      'worklet'
      const reach = keyboardReach.value
      held.set(reach)
      freeze.set(true)
      settling.set(false)
      panelSpace.set(reach)
      afterListSees(() => runOnJS(dismiss)())
    })()
    // The keyboard's end not heard of in time: the list lets go all the same.
    const turn = ++turns.current
    setTimeout(() => {
      if (turns.current === turn)
        runOnUI(thaw)()
    }, HOLD_LIMIT_MS)
    return true
  }, [isOn, keyboardReach, held, freeze, settling, panelSpace, thaw])
  const replacePanel = useCallback((focus?: () => void) => {
    if (!isOn || panelSpace.get() <= 0 || held.get() !== null)
      return false
    // Android's list follows the keyboard frame by frame: the panel's part of its padding goes as
    // the keyboard comes over it (`endAdjustment`), with no jump between. Taken out first, the list
    // showed a frame at its end without it.
    if (focus && Platform.OS === 'android')
      return false
    if (rising.get() !== null)
      return true
    // Once the list no longer keeps to its end (`isTrading`).
    startTrade(() => runOnUI(() => {
      'worklet'
      if (panelSpace.value <= 0 || rising.value !== null)
        return
      // The keyboard not asked for yet: the panel's part of the padding goes, and the keyboard is
      // asked for, at once. The list goes back to its end without the panel (it cannot keep a place
      // past it) until the keyboard lifts it; each frame between shows the list down there.
      if (focus) {
        rising.set(panelSpace.value)
        riseTo.set(panelSpace.value)
        runOnJS(focus)()
        return
      }
      // The keyboard already coming: the panel's part goes while the list is frozen, no scroll in
      // the middle of the keyboard's own.
      freeze.set(true)
      afterListSees(() => {
        if (panelSpace.value <= 0 || rising.value !== null) {
          freeze.set(false)
          return
        }
        rising.set(panelSpace.value)
        riseTo.set(panelSpace.value)
        afterListSees(() => freeze.set(false))
      })
    })())
    // A keyboard that never comes (asked for, it stayed away): the composer is let go.
    const turn = ++turns.current
    setTimeout(() => {
      if (turns.current === turn)
        runOnUI(() => {
          'worklet'
          if (rising.value !== null)
            arrive()
        })()
    }, HOLD_LIMIT_MS)
    return true
  }, [isOn, panelSpace, held, rising, riseTo, freeze, startTrade, arrive])
  // More than one part of the composer may keep the space (an app's toolbar around the built-in
  // one); the largest is the one that holds the composer up.
  const [insets] = useState(() => new Set<{ inset: number }>())
  const composerInsets = useMemo(() => {
    const publish = () => {
      let largest = 0
      insets.forEach(entry => {
        largest = Math.max(largest, entry.inset)
      })
      composerInset.set(largest)
      composerEndAdjustment.set(largest > 0 ? -largest : 0)
    }
    return (inset: number) => {
      const entry = { inset }
      insets.add(entry)
      publish()
      return () => {
        insets.delete(entry)
        publish()
      }
    }
  }, [insets, composerInset, composerEndAdjustment])
  const chatKeyboard = useMemo(
    () => (isOn ? { lift, panelSpace, offset, endAdjustment, freeze, panelHeight, replaceKeyboard, replacePanel, isTrading } : null),
    [isOn, lift, panelSpace, offset, endAdjustment, freeze, panelHeight, replaceKeyboard, replacePanel, isTrading]
  )
  return { keyboard: chatKeyboard, composerInsets }
}

/**
 * Tells the chat how much space a custom composer keeps below itself for the home indicator, which
 * the keyboard covers: the composer is then lifted by the keyboard less that space, so it keeps its
 * height while the keyboard moves. The built-in `InputToolbar` says it itself; a composer that
 * keeps no such space needs nothing.
 */
export function useComposerBottomInset (inset: number) {
  const composerInsets = useContext(ComposerInsetsContext)
  useEffect(() => composerInsets?.(inset), [composerInsets, inset])
}
