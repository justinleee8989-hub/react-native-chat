import { Platform } from 'react-native'
import type { ServerConfig } from './domain/types'
import { isDesktopApp } from './shared/desktop-app'

// The maintained desktop shell is macOS; sharing Web's ID would evict its paired browser.
export const platformID = Platform.OS === 'web' ? (isDesktopApp ? 4 : 5) : Platform.OS === 'ios' ? 1 : 2
export const defaultConfig: ServerConfig = {
  chat: process.env.EXPO_PUBLIC_OPENIM_CHAT_URL || 'http://127.0.0.1:10008',
  api: process.env.EXPO_PUBLIC_OPENIM_API_URL || 'http://127.0.0.1:10002',
  ws: process.env.EXPO_PUBLIC_OPENIM_WS_URL || 'ws://127.0.0.1:10001',
}

/**
 * QA builds only: ICE servers every call is relayed through, for a test device whose network
 * cannot reach the media server directly (a simulator's WebRTC skips the host's proxy). Unset in
 * real builds, where calls use the servers LiveKit hands out.
 */
export const callRelayServers = parseRelayServers(process.env.EXPO_PUBLIC_CALL_RELAY_ICE_SERVERS)

export function parseRelayServers (value?: string): RTCIceServer[] | undefined {
  if (!value)
    return undefined
  try {
    const servers = JSON.parse(value)
    return Array.isArray(servers) && servers.length ? servers : undefined
  } catch {
    return undefined
  }
}
