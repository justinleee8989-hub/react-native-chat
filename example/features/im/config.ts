import { Platform } from 'react-native'
import type { ServerConfig } from './domain/types'
import serverDefaults from './server-defaults.json'
import { isDesktopApp } from './shared/desktop-app'

// The maintained desktop shell is macOS; sharing Web's ID would evict its paired browser.
export const platformID = Platform.OS === 'web' ? (isDesktopApp ? 4 : 5) : Platform.OS === 'ios' ? 1 : 2
// The local defaults (and the variable names) live in server-defaults.json, which desktop staging
// reads too. The names stay spelled out here: Expo inlines only literal process.env.EXPO_PUBLIC_*
// reads, and desktop/csp.test.cjs checks that they match the file.
export const defaultConfig: ServerConfig = {
  chat: process.env.EXPO_PUBLIC_OPENIM_CHAT_URL || serverDefaults.chat.local,
  api: process.env.EXPO_PUBLIC_OPENIM_API_URL || serverDefaults.api.local,
  ws: process.env.EXPO_PUBLIC_OPENIM_WS_URL || serverDefaults.ws.local,
}
