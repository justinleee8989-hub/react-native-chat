/** The `ex` its sender set, which the APNs payload carries as is; undefined for none or one not ours. */
function notifiedEx (payload: unknown): Record<string, unknown> | undefined {
  const ex = (payload as { ex?: unknown } | null | undefined)?.ex
  if (typeof ex !== 'string' || !ex)
    return undefined
  try {
    const value: unknown = JSON.parse(ex)
    return value && typeof value === 'object' ? value as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/**
 * The conversation an offline notification is about (`{"conversationID": …}`, `group-keys/chat.ts`).
 * A call's notification has none: opening the app is enough, the call comes with it.
 */
export function notifiedConversation (payload: unknown): string | undefined {
  const conversationID = notifiedEx(payload)?.conversationID
  return typeof conversationID === 'string' && /^(si|sg)_[\w-]+$/.test(conversationID) ? conversationID : undefined
}

/**
 * The call a call's notification is about: ringing (`{"kind": "call", "room": …}`, with the
 * XIM_CALL actions), or the one that replaced it once it stopped (`callEnded`). Set by the chat
 * service (`rtc_notice.go`); docs/openim/IOS_CALL_NOTIFICATION_DESIGN_2026-12-23.md.
 */
export function notifiedCall (payload: unknown): { room?: string, ringing: boolean } | undefined {
  const ex = notifiedEx(payload)
  if (!ex || (ex.kind !== 'call' && ex.kind !== 'callEnded'))
    return undefined
  return { room: typeof ex.room === 'string' && ex.room ? ex.room : undefined, ringing: ex.kind === 'call' }
}

/**
 * The category of a ringing call's notification, and its actions' identifiers. The server names
 * the category (open-im-server apns/push.go `CallCategory`): the two must stay the same.
 */
export const CALL_CATEGORY = 'XIM_CALL'
export const CALL_ACCEPT = 'accept'
export const CALL_DECLINE = 'decline'
