import React, { useEffect } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated'
import { useT } from '../i18n'
import { ProductIcon } from './ProductIcon'
import { ProductPressable as Pressable } from './ProductPressable'
import { useProductTheme } from './theme'

/** The filled dots of a code being typed; `shake` changes to shake them once (a wrong code). */
export function PinDots ({ length, filled, shake }: { length: number, filled: number, shake: number }) {
  const t = useProductTheme()
  const offset = useSharedValue(0)
  useEffect(() => {
    if (shake)
      offset.set(withSequence(
        withTiming(-10, { duration: 50 }),
        withTiming(10, { duration: 50 }),
        withTiming(-8, { duration: 50 }),
        withTiming(8, { duration: 50 }),
        withTiming(0, { duration: 50 })
      ))
  }, [shake, offset])
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: offset.get() }] }))
  return (
    <Animated.View style={[styles.dots, style]}>
      {Array.from({ length }, (_, index) => (
        <View
          key={index}
          style={[styles.dot, { borderColor: t.text2 }, index < filled && { backgroundColor: t.text, borderColor: t.text }]}
        />
      ))}
    </Animated.View>
  )
}

/** A phone-style number pad. `extra` sits left of 0 (Face ID on the lock screen). */
export function PinPad ({
  onDigit,
  onDelete,
  extra,
  disabled = false,
}: {
  onDigit: (digit: string) => void
  onDelete: () => void
  extra?: React.ReactNode
  disabled?: boolean
}) {
  const t = useProductTheme()
  const tr = useT()
  const key = (digit: string) => (
    <Pressable
      key={digit}
      accessibilityRole='button'
      accessibilityLabel={digit}
      disabled={disabled}
      onPress={() => onDigit(digit)}
      style={({ pressed }) => [styles.key, { backgroundColor: pressed ? t.line : t.surface2, opacity: disabled ? 0.5 : 1 }]}
    >
      <Text style={[styles.digit, { color: t.text }]}>{digit}</Text>
    </Pressable>
  )
  return (
    <View style={styles.pad}>
      {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(key)}
      <View style={styles.key}>{extra}</View>
      {key('0')}
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={tr('lock.delete')}
        disabled={disabled}
        onPress={onDelete}
        style={styles.key}
      >
        <ProductIcon name='backspace' size={26} color={t.text} />
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  dots: { flexDirection: 'row', gap: 18, justifyContent: 'center' },
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  pad: { flexDirection: 'row', flexWrap: 'wrap', width: 264, columnGap: 24, rowGap: 16, justifyContent: 'center' },
  key: { width: 72, height: 72, borderRadius: 36, alignItems: 'center', justifyContent: 'center' },
  digit: { fontSize: 30, fontWeight: '400' },
})
