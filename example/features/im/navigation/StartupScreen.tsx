import React, { useEffect, useState } from 'react'
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native'
import * as SplashScreen from 'expo-splash-screen'
import { useT } from '../i18n'
import type { MessageKey } from '../i18n'
import { useProductTheme } from '../ui/theme'

/**
 * How long the system's launch screen (the mark alone) stays over this page before this page, with
 * its notice, takes over. A start ready sooner goes from the launch screen straight to the chats
 * (`SessionGuard` hides it then, after its minimum in `launch-screen.ts`): this page, shown for a
 * moment between the two, made the first screen change twice. Long enough that only a start that
 * is really slow shows it, short enough that the mark alone does not look stuck.
 */
export const STARTUP_NOTICE_AFTER_MS = 3000

/** Product UI only: authentication and native splash timing stay in their existing owners. */
/** `leaving`: signed out, and this account's teardown is still running before the login page. */
/** `onShown`: the page has been laid out, so it is on the screen. */
/** `failure` with `onRetry`: the start stopped on something the user can fix and try again (the desktop keyring). */
export function StartupScreen ({ onContinue, onShown, onRetry, failure, leaving = false }: { onContinue?: () => void, onShown?: () => void, onRetry?: () => void, failure?: MessageKey, leaving?: boolean }) {
  const tr = useT()
  const t = useProductTheme()
  const [laidOut, setLaidOut] = useState(false)
  // What this page says is needed now: signing out, or the button to go on.
  const urgent = leaving || !!onContinue || !!failure
  useEffect(() => {
    if (!laidOut)
      return
    if (urgent) {
      SplashScreen.hide()
      return
    }
    const timer = setTimeout(SplashScreen.hide, STARTUP_NOTICE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [laidOut, urgent])
  return (
    <View
      testID='product-startup'
      style={[StyleSheet.absoluteFill, styles.page, { backgroundColor: t.bg }]}
      accessibilityViewIsModal
      onLayout={() => {
        setLaidOut(true)
        onShown?.()
      }}
    >
      <Image source={require('../../../assets/images/product-startup.png')} style={styles.mark} accessibilityLabel={tr('tab.chats')} />
      <View style={styles.caption}>
        <Text style={[styles.title, { color: t.text }]}>{tr('tab.chats')}</Text>
        <Text style={[styles.subtitle, { color: t.text2 }]}>{tr('startup.tagline')}</Text>
      </View>
      <View style={styles.status} accessibilityLiveRegion='polite'>
        {failure
          ? <Text style={{ color: t.text2, fontSize: 13, textAlign: 'center', maxWidth: 360, paddingHorizontal: 24 }}>{tr(failure)}</Text>
          : <ActivityIndicator size='small' color={t.accent} />}
        {!failure && <Text style={{ color: t.text3, fontSize: 12 }}>{leaving ? tr('startup.signingOut') : onContinue ? tr('startup.slow') : tr('startup.preparing')}</Text>}
        {failure && onRetry && (
          <Pressable accessibilityRole='button' onPress={onRetry} style={{ padding: 12 }}>
            <Text style={{ color: t.accent, fontSize: 14 }}>{tr('startup.retry')}</Text>
          </Pressable>
        )}
        {onContinue && (
          <Pressable accessibilityRole='button' onPress={onContinue} style={{ padding: 12 }}>
            <Text style={{ color: t.accent, fontSize: 14 }}>{tr('startup.continue')}</Text>
          </Pressable>
        )}
      </View>
    </View>
  )
}
const styles = StyleSheet.create({
  page: { alignItems: 'center', justifyContent: 'center' },
  mark: { width: 108, height: 108 },
  caption: { position: 'absolute', top: '50%', marginTop: 78, alignItems: 'center', gap: 10 },
  title: { fontSize: 27, fontWeight: '700', letterSpacing: 2 },
  subtitle: { fontSize: 14, letterSpacing: 1 },
  status: { position: 'absolute', bottom: 58, alignItems: 'center', gap: 12 },
})
