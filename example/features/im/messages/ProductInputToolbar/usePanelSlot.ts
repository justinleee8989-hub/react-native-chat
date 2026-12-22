import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BackHandler, Keyboard, type LayoutChangeEvent, Platform } from 'react-native'
import { useChatKeyboard } from '@kesha-antonov/react-native-chat'
import { useFocusEffect } from 'expo-router'
import { KeyboardEvents } from 'react-native-keyboard-controller'
import { Easing, useAnimatedStyle, withDelay, withTiming } from 'react-native-reanimated'

export type ComposerPanel = 'more' | 'emoji'

// The list's and the library emoji keyboard's move curve, so the composer moves as it does there.
const SWITCH = { duration: 250, easing: Easing.bezier(0.1992, 0.0106, 0.2792, 0.9103) }
// A focus that brings up no keyboard (a hardware keyboard): the panel then leaves by itself.
const KEYBOARD_WAIT_MS = 800
// Closed while the chat still holds for the keyboard it replaced (`ChatKeyboard.replaceKeyboard`),
// the panel waits for the hold to end: the list is frozen until then and would not follow.
const HOLD_WAIT_MS = 350

/**
 * The composer's own panels (emoji, attachments) in the keyboard's place, traded with the keyboard.
 * On a phone a panel is drawn below the composer, out of the chat's layout, and says how far it
 * reaches up (`ChatKeyboard.panelSpace`): the chat lifts the composer by the higher of it and the
 * keyboard, and pads the list by it as by the keyboard, so the list's end stays on the composer.
 *
 * - From nothing a panel slides up, and back down when closed.
 * - From the keyboard it takes the keyboard's place: the chat holds still while the keyboard goes,
 *   then the composer moves to the panel's height (`ChatKeyboard.replaceKeyboard`).
 * - Back to the keyboard it stays, covered by the rising keyboard, until the keyboard is up.
 *
 * They used to be laid out under the composer and to come and go in one frame: the composer dropped
 * to the bottom before the keyboard rose, or jumped up by the panel over the leaving keyboard, and
 * the list, shrunk by the panel, slid back to its newest message with an animated scroll.
 *
 * Without the chat's keyboard handling (the web) a panel is laid out under the composer as before:
 * there is no keyboard to trade with.
 */
/** `bottomInset`: the space the panel keeps below itself for the home indicator. */
export function usePanelSlot (bottomInset = 0) {
  const keyboard = useChatKeyboard()
  const space = keyboard?.panelSpace
  // What the buttons say is open.
  const [panel, setPanel] = useState<ComposerPanel>()
  // What is drawn: the panel stays drawn while it leaves.
  const [drawn, setDrawn] = useState<ComposerPanel>()
  const heights = useRef<Partial<Record<ComposerPanel, number>>>({})
  const drawnRef = useRef<ComposerPanel | undefined>(undefined)
  useLayoutEffect(() => {
    drawnRef.current = drawn
  }, [drawn])
  // How the panel being shown comes in once its height is known.
  const arriving = useRef<'at-once' | 'sliding' | undefined>(undefined)
  // Each change of mind wins over what an earlier one left scheduled.
  const turn = useRef(0)
  const awaitingKeyboard = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const schedule = useCallback((run: () => void, ms: number) => {
    clearTimeout(timer.current)
    const mine = ++turn.current
    timer.current = setTimeout(() => {
      if (turn.current === mine)
        run()
    }, ms)
  }, [])
  const cancelScheduled = useCallback(() => {
    clearTimeout(timer.current)
    turn.current++
  }, [])
  // A chat left with a panel up does not keep its composer lifted.
  useEffect(() => () => {
    clearTimeout(timer.current)
    space?.set(0)
  }, [space])

  const reach = useCallback((height: number, how: 'at-once' | 'sliding') => {
    space?.set(how === 'at-once' ? height : withTiming(height, SWITCH))
  }, [space])

  /** Shows a panel, closing the keyboard if it is up. */
  const show = useCallback((next: ComposerPanel) => {
    cancelScheduled()
    awaitingKeyboard.current = false
    setPanel(next)
    setDrawn(next)
    if (!keyboard || !space) {
      Keyboard.dismiss()
      return
    }
    const known = heights.current[next] ?? 0
    keyboard.panelHeight.set(known)
    // In the keyboard's place: the chat moves it to the panel's height once the keyboard is gone.
    if (keyboard.replaceKeyboard(Keyboard.dismiss)) {
      arriving.current = undefined
      return
    }
    Keyboard.dismiss()
    // From nothing, or from another panel, the composer moves to it.
    if (known) {
      arriving.current = undefined
      reach(known, 'sliding')
    } else {
      arriving.current = 'sliding'
    }
  }, [cancelScheduled, keyboard, reach, space])

  const leave = useCallback(() => {
    if (!keyboard || !space) {
      setDrawn(undefined)
      return
    }
    keyboard.panelHeight.set(0)
    const holding = keyboard.freeze.get()
    space.set(holding ? withDelay(HOLD_WAIT_MS, withTiming(0, SWITCH)) : withTiming(0, SWITCH))
    schedule(() => setDrawn(undefined), SWITCH.duration + (holding ? HOLD_WAIT_MS : 0))
  }, [keyboard, schedule, space])

  const hide = useCallback(() => {
    awaitingKeyboard.current = false
    arriving.current = undefined
    setPanel(undefined)
    if (drawnRef.current)
      leave()
  }, [leave])

  // In a browser (the web and desktop apps) Esc closes a panel, as it closes a menu or a sheet.
  useEffect(() => {
    if (!panel || Platform.OS !== 'web' || typeof document === 'undefined')
      return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented)
        hide()
    }
    document.addEventListener('keydown', close)
    return () => document.removeEventListener('keydown', close)
  }, [panel, hide])
  // Android's back key closes a panel first, as it closes the keyboard, before it leaves the chat.
  // Only while the chat is in front: a page opened over it takes the key.
  useFocusEffect(useCallback(() => {
    if (!panel || Platform.OS !== 'android')
      return
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      hide()
      return true
    })
    return () => subscription.remove()
  }, [panel, hide]))

  /** The composer took focus: the keyboard takes the panel's place. */
  // `focus` brings the keyboard up; called at once, or by the chat once it is ready for the keyboard
  // (`ChatKeyboard.replacePanel`). Without it, the keyboard is already coming (the composer took
  // focus).
  const toKeyboard = useCallback((focus?: () => void) => {
    setPanel(undefined)
    if (!drawnRef.current || awaitingKeyboard.current) {
      focus?.()
      return
    }
    // No keyboard to wait for.
    if (!space) {
      hide()
      focus?.()
      return
    }
    awaitingKeyboard.current = true
    arriving.current = undefined
    // Not moved to the panel's height any more: the keyboard is coming.
    keyboard?.panelHeight.set(0)
    schedule(hide, KEYBOARD_WAIT_MS)
    if (!keyboard?.replacePanel(focus))
      focus?.()
  }, [hide, keyboard, schedule, space])

  useEffect(() => {
    const subscription = KeyboardEvents.addListener('keyboardDidShow', () => {
      if (!awaitingKeyboard.current)
        return
      awaitingKeyboard.current = false
      cancelScheduled()
      // Normally already covered: the keyboard reaches past the panel. Shorter, it is let down.
      leave()
    })
    return () => subscription?.remove?.()
  }, [cancelScheduled, leave])

  const onPanelLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.height
    const kind = drawnRef.current
    if (!kind || !measured)
      return
    const previous = heights.current[kind]
    heights.current[kind] = measured
    if (awaitingKeyboard.current || !keyboard)
      return
    // Up, or still to settle where the chat holds for the keyboard it replaced.
    keyboard.panelHeight.set(measured)
    const how = arriving.current
    arriving.current = undefined
    if (how)
      reach(measured, how)
    // A panel that changed its height while up: the composer follows it (while the chat holds, it
    // settles there by itself).
    else if (previous !== measured && !keyboard.freeze.get() && (space?.get() ?? 0) > 0)
      reach(measured, 'sliding')
  }, [keyboard, reach, space])

  // The panel reaches down to the screen's bottom however far up the composer stands: while the
  // chat holds for the keyboard it replaced, the composer stands higher than the panel's height.
  const fillStyle = useAnimatedStyle(() => ({ minHeight: space && space.value > 0 ? space.value + bottomInset : 0 }))

  return { panel, drawn, show, hide, toKeyboard, onPanelLayout, fillStyle, isOutOfLayout: !!space }
}
