import React from 'react'
import { Pressable, Text, View, useWindowDimensions } from 'react-native'
import { usePathname } from 'expo-router'
import { useT } from '../../i18n'
import { useProductLayout, setPhonePreview } from '../../ui/preferences'
import { useProductTheme } from '../../ui/theme'
import { DesktopNavigationProvider } from '../DesktopNavigation'
import { isDesktopProduct } from '../layout'
import { styles } from './styles'

export function ProductFrame ({ children }: React.PropsWithChildren) {
  const tr = useT()
  const { width } = useWindowDimensions()
  const t = useProductTheme()
  const layout = useProductLayout()
  const path = usePathname()
  const product = !path.startsWith('/explore') && !path.startsWith('/chat/')
  const phonePreview = product && layout.phonePreview
  // The product fills the browser tab as it fills the desktop app's window; only the phone preview
  // stands in a frame of a phone's size.
  const framed = isDesktopProduct(width) && phonePreview
  return (
    <DesktopNavigationProvider>
      <View style={[styles.stage, { backgroundColor: t.stage }, framed && styles.stageDesktop]}>
        <View
          style={[
            styles.frame,
            { backgroundColor: t.bg },
            framed && [
              styles.frameDesktop,
              { boxShadow: `0 0 0 1px ${t.line}, 0 40px 90px -40px rgba(0,0,0,.4)` },
            ],
            phonePreview && { maxWidth: 390, maxHeight: 844 },
          ]}
        >
          {phonePreview && (
            <Pressable
              accessibilityRole='button'
              onPress={() => setPhonePreview(false)}
              style={{ padding: 8 }}
            >
              <Text style={{ color: t.accent, textAlign: 'center' }}>{tr('shell.backToDesktop')}</Text>
            </Pressable>
          )}
          {children}
        </View>
      </View>
    </DesktopNavigationProvider>
  )
}
