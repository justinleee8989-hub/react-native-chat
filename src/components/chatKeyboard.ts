import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { Platform } from 'react-native'
import { useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller'
import { SharedValue, useDerivedValue, useSharedValue } from 'react-native-reanimated'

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
  /** How far the keyboard reaches into the chat, following it frame by frame. */
  lift: SharedValue<number>
  /**
   * The part of the keyboard below the chat's bottom edge, which the chat never has under it. Taken
   * in step with the keyboard's progress, as `KeyboardChatScrollView`'s `offset` is.
   */
  offset: number
  /**
   * Less the space the composer keeps below itself for the home indicator, which the keyboard
   * covers: the list's end padding is adjusted by it (`contentInsetEndAdjustment`).
   */
  endAdjustment: SharedValue<number>
}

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
  const keyboard = useReanimatedKeyboardAnimation()
  const noKeyboard = useSharedValue(0)
  // Guarded for mocks that return nothing.
  const height = keyboard?.height ?? noKeyboard
  const progress = keyboard?.progress ?? noKeyboard
  const composerInset = useSharedValue(0)
  const lift = useDerivedValue(() =>
    (isOn ? Math.max(0, -height.value - offset * progress.value - composerInset.value) : 0))
  const endAdjustment = useSharedValue(0)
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
      endAdjustment.set(largest > 0 ? -largest : 0)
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
  }, [insets, composerInset, endAdjustment])
  const chatKeyboard = useMemo(
    () => (isOn ? { lift, offset, endAdjustment } : null),
    [isOn, lift, offset, endAdjustment]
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
