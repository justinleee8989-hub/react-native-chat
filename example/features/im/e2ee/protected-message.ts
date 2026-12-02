import type { IMMessage } from '../domain/types'
import { ProductError } from '../shared/product-error.ts'

/** Ordinary SDK calls must not receive local protected drafts, decrypted
 * content, or reply snapshots containing either. Bound metadata inspection. */
export function requiresEncryptedTransport (message: IMMessage): boolean {
  const pending: unknown[] = [message]
  const seen = new Set<object>()
  let remainingMetadata = 1024 * 1024
  while (pending.length) {
    const value = pending.pop()
    if (!value || typeof value !== 'object')
      continue
    if (seen.has(value) || seen.size >= 32 || Array.isArray(value))
      return true
    seen.add(value)
    const item = value as Partial<IMMessage>
    if (item.encryptedText || item.encryptedPending || item.encryptedUnavailable || item.encryptedForward
      || item.encryptedAttachment || item.encryptedControl || item.protectedControl || item.protectedUpload)
      return true
    if (item.quoteElem?.quoteMessage)
      pending.push(item.quoteElem.quoteMessage)
    for (const [kind, raw] of [['reply', item.ex], ['wire', item.customElem?.data]] as const) {
      if (typeof raw !== 'string')
        continue
      remainingMetadata -= raw.length
      if (remainingMetadata < 0)
        return true
      try {
        const decoded = JSON.parse(raw)
        if (kind === 'wire' && decoded?.e2ee === 1)
          return true
        if (kind === 'reply' && decoded?.imRichReplyV1)
          pending.push(decoded.imRichReplyV1)
      } catch {
        // Other clients may use opaque, non-JSON extensions.
      }
    }
  }
  return false
}

export function requireUnprotectedMessage (message: IMMessage): void {
  if (requiresEncryptedTransport(message))
    throw new ProductError('e2ee.messageUnsupported')
}
