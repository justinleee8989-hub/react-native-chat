/**
 * The conversation an offline notification is about, from the `ex` its sender set
 * (`{"conversationID": …}`, `group-keys/chat.ts`), which the APNs payload carries as is. A call's
 * notification (`{"kind": "call"}`) has none: opening the app is enough, the call comes with it.
 */
export function notifiedConversation (payload: unknown): string | undefined {
  const ex = (payload as { ex?: unknown } | null | undefined)?.ex
  if (typeof ex !== 'string' || !ex)
    return undefined
  try {
    const conversationID = (JSON.parse(ex) as { conversationID?: unknown } | null)?.conversationID
    return typeof conversationID === 'string' && /^(si|sg)_[\w-]+$/.test(conversationID) ? conversationID : undefined
  } catch {
    return undefined
  }
}
