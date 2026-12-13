import type { IMessage } from '@kesha-antonov/react-native-chat'
import type { Session } from '../domain/types'
import { ProductError, ServerError } from '../shared/product-error.ts'
export interface MessageExtra {
  text?: string
  /** An encrypted message's edit, as its author's device sealed it; chat never sees its text. */
  cipher?: string
  editedAt?: number
  reactions?: Record<string, Record<string, boolean>>
  revision: number
}
export function batchMessageIDs (ids: string[], batchSize = 100) {
  const size = Math.max(1, Math.floor(batchSize))
  const batches: string[][] = []
  for (let index = 0; index < ids.length; index += size)
    batches.push(ids.slice(index, index + size))
  return batches
}
/**
 * `current` itself when `incoming` changes nothing: the chat page polls every few seconds, and a
 * new object each time re-projected and re-checked every message on screen.
 */
export function mergeMessageExtras (current: Record<string, MessageExtra>, incoming: Record<string, MessageExtra>) {
  let next: Record<string, MessageExtra> | undefined
  for (const [id, value] of Object.entries(incoming)) {
    const existing = current[id]
    if (existing && (existing.revision > value.revision || (existing.revision === value.revision && JSON.stringify(existing) === JSON.stringify(value))))
      continue
    next = next || { ...current }
    next[id] = value
  }
  return next || current
}
/**
 * `reactionsOnly` is for end-to-end encrypted messages: their edits are opened and verified apart
 * and applied to the message itself, so a server record may add reactions but never text or an
 * edit mark.
 */
export function applyExtras<T extends IMessage> (message: T, extra?: MessageExtra, reactionsOnly = false): T {
  if (!extra || message.system)
    return message
  const reactions = Object.entries(extra.reactions || {}).map(([emoji, actors]) => ({ emoji, userIds: Object.keys(actors).filter(id => actors[id]) }))
  if (reactionsOnly)
    return { ...message, reactions }
  return { ...message, text: extra.text ?? message.text, isEdited: !!extra.editedAt, editedAt: extra.editedAt, reactions }
}
export async function messageExtras (session: Session, url: string, request: Record<string, unknown>) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/user/message/extras`, { method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', token: session.chatToken || '', operationID: `message-${Date.now()}` }, body: JSON.stringify(request) })
    const result = await response.json()
    if (!response.ok || result.errCode)
      // A server failure is explained by its code; a reply that is not one is said by us.
      throw result?.errCode ? new ServerError(result, response.status) : new ProductError('extras.unavailable')
    return (result.data?.records || {}) as Record<string, MessageExtra>
  } finally {
    clearTimeout(timer)
  }
}

/**
 * When to try again to open a sealed edit that did not open: a failure can be passing (the author's
 * device directory not reachable yet), so it is tried a few more times, further apart, then left.
 * `failures` counts the failed opens so far; undefined means stop.
 */
export function sealedEditRetryDelay (failures: number) {
  return failures >= 1 && failures <= 3 ? 5000 * 3 ** (failures - 1) : undefined
}

/** Resolve freshly sent SDK messages against authenticated history, never guess a sequence. */
export async function resolveExtraSequence (
  message: { clientMsgID: string, seq?: number },
  loadPage: (cursor: string) => Promise<{ messages: { clientMsgID: string, seq?: number }[], hasMore: boolean, cursor: string }>
) {
  if (Number.isSafeInteger(message.seq) && (message.seq || 0) > 0)
    return message.seq!
  let cursor = ''
  const visited = new Set<string>([''])
  while (true) {
    const page = await loadPage(cursor)
    const found = page.messages.find(item => item.clientMsgID === message.clientMsgID)
    if (found) {
      if (Number.isSafeInteger(found.seq) && (found.seq || 0) > 0)
        return found.seq!
      throw new ProductError('extras.notSynced')
    }
    if (!page.hasMore)
      throw new ProductError('extras.notAccessible')
    if (!page.cursor || visited.has(page.cursor))
      throw new ProductError('history.notAdvancing')
    visited.add(page.cursor)
    cursor = page.cursor
  }
}
