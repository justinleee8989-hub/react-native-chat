import { Platform } from 'react-native'
import type { ServerConfig } from './domain/types'
import { isDesktopApp } from './shared/desktop-app'

// The maintained desktop shell is macOS; sharing Web's ID would evict its paired browser.
export const platformID = Platform.OS === 'web' ? (isDesktopApp ? 4 : 5) : Platform.OS === 'ios' ? 1 : 2
// The variable names and local defaults are those of desktop/server-defaults.json (staging reads
// it; desktop/stage.test.cjs checks these lines against it). Both stay spelled out here: Expo inlines
// only literal process.env.EXPO_PUBLIC_* reads, and a literal default is folded away once the
// variable is set, while importing the JSON put the local addresses into every release bundle, which
// check-android-signing then refused (2026-12-28).
export const defaultConfig: ServerConfig = {
  chat: process.env.EXPO_PUBLIC_OPENIM_CHAT_URL || 'http://127.0.0.1:10008',
  api: process.env.EXPO_PUBLIC_OPENIM_API_URL || 'http://127.0.0.1:10002',
  ws: process.env.EXPO_PUBLIC_OPENIM_WS_URL || 'ws://127.0.0.1:10001',
}
