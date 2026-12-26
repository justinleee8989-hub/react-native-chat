import React, { useEffect, useState } from 'react'
import { AppState, Platform, StyleSheet, View } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { usePrivacyScreen } from '../ui/preferences'
import { useProductTheme } from '../ui/theme'
import { TopLayer } from '../ui/TopLayer'

type SecureScreen = { setSecureScreen: (enabled: boolean) => Promise<boolean> }

/**
 * 隐私与安全 → 隐私屏幕 (FRONTEND_SECURITY_REVIEW_2026-12-24.md 低-5). On Android the window is
 * marked secure: no screenshots, no screen recording, and a blank picture in the recent apps. iOS
 * cannot stop screenshots; on both phones the app covers itself while it is not in the foreground,
 * so the app switcher's picture shows no chat.
 */
export default function PrivacyScreen () {
  const on = usePrivacyScreen()
  const t = useProductTheme()
  const [foreground, setForeground] = useState(AppState.currentState === 'active')
  useEffect(() => {
    if (Platform.OS === 'web')
      return
    void requireOptionalNativeModule<SecureScreen>('XimProtectedMedia')?.setSecureScreen(on).catch(() => {})
  }, [on])
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setForeground(state === 'active'))
    return () => subscription.remove()
  }, [])
  if (!on || foreground || Platform.OS === 'web')
    return null
  return (
    <TopLayer>
      <View testID='privacy-cover' style={[StyleSheet.absoluteFill, { backgroundColor: t.bg }]} />
    </TopLayer>
  )
}
