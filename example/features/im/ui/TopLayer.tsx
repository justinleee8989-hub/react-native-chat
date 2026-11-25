import React from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { FullWindowOverlay } from 'react-native-screens'

/**
 * Above every page and modal: on iOS a pushed native screen and a Modal both cover views drawn
 * after the navigator, so this draws in a window of its own. Touches outside its children pass on.
 */
export function TopLayer ({ children }: React.PropsWithChildren) {
  if (Platform.OS === 'ios')
    return <FullWindowOverlay>{children}</FullWindowOverlay>
  return <View pointerEvents='box-none' style={[StyleSheet.absoluteFill, styles.layer]}>{children}</View>
}

const styles = StyleSheet.create({
  layer: { zIndex: 1000, elevation: 1000 },
})
