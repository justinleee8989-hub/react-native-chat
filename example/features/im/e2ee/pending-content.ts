import type { IMMessage } from '../domain/types'
import { parseEncryptedContent } from './message-content.ts'
import { projectEncryptedContent } from './message-projection.ts'

/**
 * Shows a still-queued message as the user wrote it, at the time it was written.
 * Its body comes from the local outbox, already checked by the engine. Anything
 * unreadable keeps the generic placeholder: never guess at its content.
 */
export function projectPendingContent (placeholder: IMMessage, body: Uint8Array | undefined, self: string): IMMessage {
  if (!body?.byteLength)
    return placeholder
  try {
    const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) as { id?: unknown, ts?: unknown }
    if (payload?.id !== placeholder.clientMsgID)
      return placeholder
    const content = parseEncryptedContent(payload)
    // Edits and revocations are controls, not chat rows of their own.
    if (content.type === 'edit' || content.type === 'revoke' || content.type === 'revoked')
      return placeholder
    const written = typeof payload.ts === 'number' && Number.isSafeInteger(payload.ts) && payload.ts > 0
      ? payload.ts < 1e12 ? payload.ts * 1000 : payload.ts
      : placeholder.createTime ?? placeholder.sendTime
    return { ...projectEncryptedContent(placeholder, content, self), sendTime: placeholder.sendTime, createTime: written,
      status: 3, encryptedPending: true }
  } catch {
    return placeholder
  } finally {
    body.fill(0)
  }
}

/**
 * Unsent messages stay after the conversation's history, near the composer, in the
 * order they were written. A confirmed message carries the server's time, taken when
 * its turn in the send queue came, which can be later than when a still-queued message
 * was written: comparing the two would put unsent messages inside the history.
 * The bubble shows `createTime`, the time the message was written.
 */
export function orderPending (messages: IMMessage[], now = Date.now()): IMMessage[] {
  return [...messages]
    .sort((a, b) => (a.createTime ?? 0) - (b.createTime ?? 0))
    .map((message, index) => ({ ...message, sendTime: now + index }))
}
