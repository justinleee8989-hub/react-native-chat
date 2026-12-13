import React, { useRef, useState } from 'react'
import { Keyboard, Platform, Pressable, Text, TextInput, View, type TextStyle, type TextInputProps } from 'react-native'
import { useT } from '../../i18n'
import { useProductLayout } from '../preferences'
import { ProductIcon } from '../ProductIcon'
import { useProductTheme } from '../theme'
import { styles } from './styles'

export function ProductSearch ({ side = false, ...props }: TextInputProps & { side?: boolean }) {
  const tr = useT()
  const { desktop } = useProductLayout()
  const t = useProductTheme()
  const input = useRef<React.ComponentRef<typeof TextInput>>(null)
  const [focused, setFocused] = useState(false)
  // A phone's way out of a search: 取消 clears it and puts the keyboard away. PC has Esc and the pointer.
  const cancelable = !desktop && (focused || !!props.value)
  return (
    <View
      style={[
        styles.searchRow,
        { marginHorizontal: side && desktop ? 14 : 16 },
      ]}
    >
      <View style={[styles.search, { backgroundColor: t.surface2 }]}>
        <ProductIcon name='search' size={20} color={t.text3} />
        <TextInput
          ref={input}
          accessibilityLabel={props.placeholder || tr('chats.search')}
          placeholderTextColor={t.text3}
          {...props}
          onFocus={event => {
            setFocused(true)
            props.onFocus?.(event)
          }}
          onBlur={event => {
            setFocused(false)
            props.onBlur?.(event)
          }}
          style={[
            Platform.OS === 'web' ? ({ outlineStyle: 'none' } as unknown as TextStyle) : undefined,
            styles.searchInput,
            { color: t.text },
            props.style,
          ]}
        />
      </View>
      {cancelable && (
        <Pressable
          accessibilityRole='button'
          hitSlop={8}
          onPress={() => {
            if (props.value)
              props.onChangeText?.('')
            input.current?.blur()
            Keyboard.dismiss()
          }}
        >
          <Text style={{ color: t.accent, fontSize: 16 }}>{tr('common.cancel')}</Text>
        </Pressable>
      )}
    </View>
  )
}
