import { isSessionErrorCode } from './sdk-login-error.ts'

/**
 * The chat server refusing the chat token (an `errCode` of 1501–1507, as `sdk-login-error.ts`
 * lists): its sign-in ended there, for instance by a password reset on another device, while the
 * OpenIM connection may still be up and send no event. Without this the app stayed signed in with
 * every encrypted message shown as 这条消息暂时无法显示 and no way back but signing out, which
 * forgets this device's encryption keys (2026-12-28). Listeners sign out keeping them, as an
 * expired OpenIM token does.
 */
const listeners = new Set<(chatToken: string) => void>()

export function onChatTokenRefused (listener: (chatToken: string) => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Reports `code` if it is a token error: the refused token, so a late reply about an older sign-in is ignored. */
export function reportChatTokenError (chatToken: string, code: unknown) {
  if (typeof code !== 'number' || !isSessionErrorCode(code))
    return
  for (const listener of [...listeners])
    listener(chatToken)
}
