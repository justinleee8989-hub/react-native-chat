import React, { RefObject, useCallback, useEffect, useRef } from 'react'
import { AppState, Platform, TextInput } from 'react-native'
import { KeyboardController } from 'react-native-keyboard-controller'

const isKeyboardVisible = () => KeyboardController.isVisible?.() ?? false

/**
 * Focusing the composer with its keyboard, and telling whether someone is typing in it.
 *
 * Android shows the keyboard only for the window that has the focus, and while the long-press menu
 * (a Modal, its own window) is still going away, the app's window does not have it yet: the input
 * got its cursor but no keyboard. The keyboard is asked for again once the window has its focus
 * back.
 */
export function useComposerFocus (textInputRef: RefObject<React.ComponentRef<typeof TextInput>>) {
  const hasWindowFocusRef = useRef(true)
  const isKeyboardDueRef = useRef(false)
  // Whether the keyboard was up when the window lost its focus: the menu put it away, and an input
  // put away by Back still counts as focused, so neither says whether someone was typing.
  const wasKeyboardUpRef = useRef(false)

  const showKeyboard = useCallback(() => {
    const input = textInputRef.current
    if (!input)
      return

    // An input that kept its focus while the keyboard went away (under the menu, or by Back) is
    // not focused again by `focus()`, so it lets go first.
    if (Platform.OS === 'android' && input.isFocused?.() && !isKeyboardVisible())
      input.blur()
    input.focus()
  }, [textInputRef])

  useEffect(() => {
    if (Platform.OS !== 'android')
      return

    const blur = AppState.addEventListener('blur', () => {
      hasWindowFocusRef.current = false
      wasKeyboardUpRef.current = isKeyboardVisible()
    })
    const focus = AppState.addEventListener('focus', () => {
      hasWindowFocusRef.current = true
      if (!isKeyboardDueRef.current)
        return

      isKeyboardDueRef.current = false
      showKeyboard()
    })
    return () => {
      blur.remove()
      focus.remove()
    }
  }, [showKeyboard])

  const focusComposer = useCallback(() => {
    // After the menu's exit, so the keyboard does not fight the lifted bubble flying back.
    requestAnimationFrame(() => {
      if (hasWindowFocusRef.current)
        showKeyboard()
      else
        isKeyboardDueRef.current = true
    })
  }, [showKeyboard])

  /** Whether the composer is being typed in: focused, and on Android with its keyboard up. */
  const isTyping = useCallback(() => {
    if (!textInputRef.current?.isFocused?.())
      return false
    if (Platform.OS !== 'android')
      return true
    return hasWindowFocusRef.current ? isKeyboardVisible() : wasKeyboardUpRef.current
  }, [textInputRef])

  return { focusComposer, isTyping }
}
