import type { IMMessage } from './types'

/**
 * Where a saved message came from (收藏夹 shows "转发自 X"), kept in the message's ex beside the
 * other extensions so any client can read it.
 */
export function forwardOrigin (message?: IMMessage): string | undefined {
  try {
    const value = JSON.parse(message?.ex || '{}')?.forwardedFrom
    return typeof value?.name === 'string' && value.name ? value.name : undefined
  } catch {
    return undefined
  }
}

/** The whole origin (who and their ID), for a protected copy to carry inside its body. */
export function forwardOriginOf (message?: IMMessage): { userID: string, name: string } | undefined {
  try {
    const value = JSON.parse(message?.ex || '{}')?.forwardedFrom
    return typeof value?.name === 'string' && value.name ? { userID: typeof value.userID === 'string' ? value.userID : '', name: value.name } : undefined
  } catch {
    return undefined
  }
}

/**
 * Whom a copy saved to 收藏夹 came from: the origin it already carries (a saved copy saved again),
 * otherwise its sender.
 */
export function savedCopyOrigin (message: IMMessage): { userID: string, name: string } {
  return forwardOriginOf(message) ?? { userID: message.sendID || '', name: message.senderNickname || message.sendID || '' }
}

export function withForwardOrigin (ex: string | undefined, origin: { userID: string, name: string }) {
  let extensions: Record<string, unknown> = {}
  try {
    const parsed = JSON.parse(ex || '{}')
    extensions = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : { originalEx: ex }
  } catch {
    extensions = { originalEx: ex }
  }
  return JSON.stringify({ ...extensions, forwardedFrom: origin })
}
