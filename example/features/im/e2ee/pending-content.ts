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
 * Unsent messages read back from the outbox take their place in the chat at the time they
 * were written (`createTime`, which the bubble shows), as a failed message of an ordinary
 * chat does. They are not sent again on their own: put after the whole history, a message
 * that failed once stayed below every message sent after it, for good.
 */
export function orderPending (messages: IMMessage[], now = Date.now()): IMMessage[] {
  return messages
    .map(message => ({ ...message, sendTime: message.createTime || message.sendTime || now }))
    .sort((a, b) => a.sendTime - b.sendTime)
}
