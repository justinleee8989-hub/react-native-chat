import { SharedValue, useAnimatedStyle } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useComposerBottomInset } from '../components/chatKeyboard'
import { useTheme } from '../hooks/useTheme'

/**
 * The toolbar's bottom padding: the home indicator's inset, given up as the emoji panel
 * (`emojiOpen`) takes its place.
 *
 * The keyboard covers the inset instead of taking it away: the chat lifts the toolbar by the
 * keyboard's height less this inset (`useComposerBottomInset`), so the toolbar keeps its height
 * while the keyboard moves. Giving the inset up frame by frame resized the list above with every frame, and
 * the list's end slid under the toolbar as the keyboard closed and came back a moment later.
 */
export function useKeyboardInset (emojiOpen: SharedValue<number>, bottomInsetProp?: number) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()

  // The island floats 9 above the home indicator (`INPUT_BUBBLE_BOTTOM`), and 9 above the
  // keyboard, which covers the indicator's inset.
  const bottomInset = bottomInsetProp ?? insets.bottom
  useComposerBottomInset(bottomInset)
  const bottomGap = theme.spacing.inputToolbarPaddingV
  return useAnimatedStyle(() => ({
    paddingBottom: bottomGap + bottomInset * (1 - Math.min(1, Math.max(0, emojiOpen.value))),
  }))
}
