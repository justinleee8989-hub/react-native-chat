import { requireUnprotectedMessage } from '../../e2ee/protected-message.ts'
import type { AttachmentBatch } from '../../messages/attachment-batch'
import { ProductError } from '../../shared/product-error.ts'

/** Ordinary storage is not a fallback for the encrypted outbox. */
export function requireUnprotectedBatch (batch: AttachmentBatch): void {
  if (batch.requiresProtection)
    throw new ProductError('e2ee.messageUnsupported')
  if (batch.reply)
    requireUnprotectedMessage(batch.reply)
  for (const item of batch.items)
    if (item.prepared)
      requireUnprotectedMessage(item.prepared)
}
