import { useEffect } from 'react'
import { Appearance, LogBox, Platform, StyleSheet } from 'react-native'
import { Stack } from 'expo-router'
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router/react-navigation'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import 'react-native-reanimated'

import { startAppUpdates } from '@/features/im/application/app-update'
import { startVersionChecks } from '@/features/im/application/app-version'
import CallOverlay from '@/features/im/calls/CallOverlay'
import AppLock from '@/features/im/navigation/AppLock'
import AppUpdateBanner from '@/features/im/navigation/AppUpdateBanner'
import AppUpgradePrompt from '@/features/im/navigation/AppUpgradePrompt'
import { chatPushAnimation } from '@/features/im/navigation/chat-transition'
import InAppNoticeBanner from '@/features/im/navigation/InAppNoticeBanner'
import PrivacyScreen from '@/features/im/navigation/PrivacyScreen'
import { ProductFrame } from '@/features/im/navigation/ProductShell'
import SessionGuard from '@/features/im/navigation/SessionGuard'
import { StartupReadinessProvider } from '@/features/im/navigation/StartupReadiness'
import { PairingRequestPrompt } from '@/features/im/profile/PairingRequestPrompt'
import { useProductAppearance, useProductScheme } from '@/features/im/ui/preferences'

// Hand off to the first laid-out app frame without a white fade covering ready content.
SplashScreen.setOptions({ fade: false, duration: 0 })
void SplashScreen.preventAutoHideAsync()

// A development build packaged without Metro (the device QA builds) has no dev server for Expo's
// devtools socket, and says so on every launch; with Metro it connects and says nothing.
// Keyboard Controller's chat scroll view hands Reanimated dependency arrays, which native ignores;
// Reanimated still says so once in development. Our own worklet hooks pass none.
LogBox.ignoreLogs([
  'Open debugger to view warnings',
  'Cannot create devtools websocket connections in embedded environments',
  '[Reanimated] Dependencies should only be used on the web',
])

// 热更新: launch reports and the check on coming back to the front (the cold start checks natively).
startAppUpdates()
startVersionChecks()

export default function RootLayout () {
  // The app's own light or dark (外观 can differ from the system's): 'auto' followed the system,
  // and a dark app on a light phone had dark clock and icons on its dark pages.
  const productScheme = useProductScheme()
  // The app's own 外观 choice goes to the native side too: Android drew the status bar icons and the
  // navigation bar for the phone's mode (dark icons on a dark app, a light bar under it).
  const appearance = useProductAppearance()
  useEffect(() => {
    if (Platform.OS !== 'web')
      Appearance.setColorScheme(appearance === 'auto' ? 'unspecified' : appearance)
  }, [appearance])

  return (
    <GestureHandlerRootView style={styles.container}>
      {/* Apps are expected to mount KeyboardProvider once, at the root.
          Chat detects it and does not mount a second one. */}
      <KeyboardProvider>
        {/* The navigation's colours (the page behind a sliding screen) follow the app's 外观 too, not
            the system's: a dark app on a light phone flashed white behind every push. */}
        <StartupReadinessProvider><ThemeProvider value={productScheme === 'dark' ? DarkTheme : DefaultTheme}>
          {/* A screen covered by another stops rendering but keeps its state (React Activity):
              the tabs, and the chat list in them, do no work while a chat is open on top. */}
          <ProductFrame><Stack screenOptions={{ headerShown: false }} activityEnabled>
            <Stack.Screen name='(tabs)' />
            <Stack.Screen name='auth' />
            <Stack.Screen name='legal' />
            <Stack.Screen name='chat' />
            <Stack.Screen name='explore' />
            <Stack.Screen name='chats' options={{ animation: chatPushAnimation }} />
            <Stack.Screen name='modal' options={{ headerShown: true, presentation: 'modal', title: 'Modal' }} />
          </Stack></ProductFrame>
          <CallOverlay />
          <InAppNoticeBanner />
          <AppUpdateBanner />
          <AppUpgradePrompt />
          <PairingRequestPrompt />
          <SessionGuard />
          {/* Last, so a closed passcode lock covers everything else. */}
          <AppLock />
          <PrivacyScreen />
          <StatusBar style={productScheme === 'dark' ? 'light' : 'dark'} />
        </ThemeProvider></StartupReadinessProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
})
