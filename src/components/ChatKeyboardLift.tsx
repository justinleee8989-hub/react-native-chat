import React from 'react'
import { StyleProp, ViewStyle } from 'react-native'
import Animated, { useAnimatedStyle } from 'react-native-reanimated'

import { useChatKeyboard } from './chatKeyboard'

interface ChatKeyboardLiftProps {
  children: React.ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * Rides up on the keyboard (see `ChatKeyboard`): the composer stays on top of it, moved rather
 * than laid out again, so nothing above it changes size while the keyboard moves.
 */
export function ChatKeyboardLift ({ children, style }: ChatKeyboardLiftProps) {
  const keyboard = useChatKeyboard()
  const lift = keyboard?.lift
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -(lift?.value ?? 0) }],
  }))
  // collapsable={false}: a view whose only paint prop is an animated transform must keep its
  // native node (see the note on TEST_ID.CONTENT in `Chat`).
  return (
    <Animated.View collapsable={false} pointerEvents='box-none' style={[style, animatedStyle]}>
      {children}
    </Animated.View>
  )
}
