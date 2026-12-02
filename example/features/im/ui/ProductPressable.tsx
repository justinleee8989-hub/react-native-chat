import React, { useState } from 'react'
import { Platform, Pressable, type PressableProps } from 'react-native'
import { useProductLayout } from './preferences'

/** Desktop hover shares the prototype's pressed surface; touch keeps native feedback. */
export function ProductPressable ({
  style,
  onHoverIn,
  onHoverOut,
  disabled,
  ...props
}: PressableProps) {
  const { desktop } = useProductLayout()
  const [hovered, setHovered] = useState(false)
  return (
    <Pressable
      // On a phone a row shows it is pressed only once the touch has stayed a moment, as the
      // platform's own lists do: at once, every row a scroll started on lit up under the finger.
      unstable_pressDelay={Platform.OS === 'web' ? undefined : 100}
      {...props}
      disabled={disabled}
      onHoverIn={event => {
        setHovered(true)
        onHoverIn?.(event)
      }}
      onHoverOut={event => {
        setHovered(false)
        onHoverOut?.(event)
      }}
      style={
        typeof style === 'function'
          ? state =>
            style({ ...state, pressed: state.pressed || (desktop && hovered && !disabled) })
          : style
      }
    />
  )
}
