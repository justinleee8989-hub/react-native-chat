import { LogBox, StyleSheet } from 'react-native'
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
import { ProductFrame } from '@/features/im/navigation/ProductShell'
import SessionGuard from '@/features/im/navigation/SessionGuard'
import { StartupReadinessProvider } from '@/features/im/navigation/StartupReadiness'
import { useColorScheme } from '@/hooks/use-color-scheme'

// Hand off to the first laid-out app frame without a white fade covering ready content.
SplashScreen.setOptions({ fade: false, duration: 0 })
void SplashScreen.preventAutoHideAsync()

LogBox.ignoreLogs(['Open debugger to view warnings'])

// 热更新: launch reports and the check on coming back to the front (the cold start checks natively).
startAppUpdates()
startVersionChecks()

export default function RootLayout () {
  const colorScheme = useColorScheme()

  return (
    <GestureHandlerRootView style={styles.container}>
      {/* Apps are expected to mount KeyboardProvider once, at the root.
          Chat detects it and does not mount a second one. */}
      <KeyboardProvider>
        <StartupReadinessProvider><ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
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
          <SessionGuard />
          {/* Last, so a closed passcode lock covers everything else. */}
          <AppLock />
          <StatusBar style='auto' />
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
