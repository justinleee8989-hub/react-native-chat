import type { IMMessage, Session } from '../domain/types'
import { batchMessageIDs, messageExtras } from './extras'
import type { MessageExtra } from './extras'

const FEATURE_DISABLED = 20201

export interface MessageProjectionService {
  load: (conversationID: string, messageIDs: string[]) => Promise<Record<string, MessageExtra>>
}

export function createMessageProjectionService (session: Session, url: string): MessageProjectionService {
  return {
    async load (conversationID, messageIDs) {
      const records: Record<string, MessageExtra> = {}
      for (const batch of batchMessageIDs([...new Set(messageIDs.filter(Boolean))])) {
        if (!batch.length)
          continue
        let found: Record<string, MessageExtra>
        try {
          found = await messageExtras(session, url, { action: 'get', conversationID, messageIDs: batch })
        } catch (error) {
          // FeatureDisabled: this server keeps no edits or reactions, so there are none to show, and
          // previews, quotes and forwards go on with the SDK's own messages.
          if ((error as { errCode?: number })?.errCode === FEATURE_DISABLED)
            return {}
          throw error
        }
        Object.assign(records, found)
      }
      return records
    },
  }
}

/** Attach display metadata on a copy; preserve the SDK message as the source of truth. */
export function projectMessage (message: IMMessage, extra?: MessageExtra, records: Record<string, MessageExtra> = {}): IMMessage {
  if (!extra || message.contentType >= 1000 || message.contentType === 2101)
    return { ...message, ...(message.quoteElem?.quoteMessage ? { quoteElem: {
      ...message.quoteElem,
      quoteMessage: projectQuotedSource(message.quoteElem.quoteMessage, records),
    } } : {}) }
  return { ...message, projection: {
    text: extra.text,
    editedAt: extra.editedAt,
    reactions: extra.reactions,
    revision: extra.revision,
  }, ...(message.quoteElem?.quoteMessage ? { quoteElem: {
    ...message.quoteElem,
    quoteMessage: projectQuotedSource(message.quoteElem.quoteMessage, records),
  } } : {}) }
}

function projectQuotedSource (message: IMMessage, records: Record<string, MessageExtra>): IMMessage {
  const extra = records[message.clientMsgID]
  // An encrypted source's text comes only from its decrypted control records, never the server's.
  if (!extra || message.encryptedText || message.contentType >= 1000 || message.contentType === 2101)
    return { ...message }
  return { ...message, projection: { text: extra.text, editedAt: extra.editedAt, reactions: extra.reactions, revision: extra.revision } }
}

/** Build an SDK-compatible source copy for quote/forward creation, without display-only fields. */
export function sdkMessageWithProjection (message: IMMessage, extra?: MessageExtra): IMMessage {
  const source = { ...message }
  delete source.projection
  // Decrypted control records are authoritative for encrypted messages. A
  // delayed plaintext extras response must not overwrite them or a newer edit.
  const projected = message.encryptedText || (message.projection && (!extra || message.projection.revision > extra.revision))
    ? message.projection
    : extra
  if (!projected?.text || source.contentType >= 1000 || source.contentType === 2101)
    return source
  if (source.contentType === 106 && source.atTextElem)
    return { ...source, atTextElem: { ...source.atTextElem, text: projected.text } }
  if (source.contentType === 114 && source.quoteElem)
    return { ...source, quoteElem: { ...source.quoteElem, text: projected.text } }
  if (source.textElem)
    return { ...source, textElem: { ...source.textElem, content: projected.text } }
  return source
}

export function searchableText (message: IMMessage) {
  if (message.projection?.text !== undefined)
    return message.projection.text
  if (message.contentType === 106)
    return message.atTextElem?.text || ''
  if (message.contentType === 114)
    return message.quoteElem?.text || ''
  return message.textElem?.content || ''
}
