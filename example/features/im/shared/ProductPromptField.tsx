import React from 'react'
import { Platform, StyleSheet, TextInput, type TextStyle, type TextInputProps } from 'react-native'
import { useProductTheme } from '../ui/theme'

/**
 * iOS reuses native text inputs, and a letterSpacing or fontVariant set on one stayed on the next
 * input that used the view (the sign-in field kept a closed code field's wide digits). These two
 * styles are therefore never passed on.
 */
function withoutLeakingStyles (style: TextInputProps['style']) {
  const rest = { ...StyleSheet.flatten(style) }
  delete rest.letterSpacing
  delete rest.fontVariant
  return rest
}

export function ProductPromptField (props: TextInputProps) {
  const t = useProductTheme()
  return (
    <TextInput
      autoFocus
      accessibilityLabel={props.placeholder}
      placeholderTextColor={t.text3}
      {...props}
      style={[{
        ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : {}),
        width: '100%',
        height: props.multiline ? 96 : 44,
        borderRadius: 12,
        marginTop: 8,
        paddingHorizontal: 12,
        paddingVertical: props.multiline ? 10 : 12,
        fontSize: 16,
        lineHeight: props.multiline ? 22 : undefined,
        color: t.text,
        backgroundColor: t.surface2,
        textAlignVertical: props.multiline ? 'top' : 'center',
      }, withoutLeakingStyles(props.style)]}
    />
  )
}
