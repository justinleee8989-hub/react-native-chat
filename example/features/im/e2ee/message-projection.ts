import type { IMMessage } from '../domain/types'
import { attachReply, readReply } from '../messages/composer.ts'
import { projectEncryptedReply } from './encrypted-reply.ts'
import type { parseEncryptedContent } from './message-content'
import { projectStructuredContent } from './structured-content.ts'

export function projectEncryptedContent (message: IMMessage, content: ReturnType<typeof parseEncryptedContent>, self: string): IMMessage {
  const projected = projectEncryptedReply({ ...message, encryptedText: true, encryptedUnavailable: undefined,
    textElem: undefined, quoteElem: undefined, cardElem: undefined, locationElem: undefined,
    atTextElem: undefined, fileElem: undefined, pictureElem: undefined, soundElem: undefined, videoElem: undefined,
    ex: undefined, projection: undefined, notificationElem: undefined, encryptedAttachment: undefined,
    encryptedForward: undefined, encryptedControl: undefined, protectedControl: undefined, protectedUpload: undefined,
  }, content.reply)
  if (content.type === 'edit' || content.type === 'revoke')
    return { ...projected, encryptedControl: { target: content.target } }
  if (content.type === 'revoked')
    return { ...projected, contentType: 2101, notificationElem: { detail: JSON.stringify({ revokedBySelf: message.sendID === self }) } }
  if ('media' in content)
    return { ...projected, contentType: 105, encryptedForward: content.type === 'forward' ? true : undefined,
      encryptedAttachment: content.media, fileElem: { fileName: content.media.name, fileSize: content.media.size }, protectedUpload: undefined }
  if (content.type === 'card' || content.type === 'location' || content.type === 'mention')
    return { ...projected, ...projectStructuredContent(content), encryptedForward: content.forward, ...(content.editedAt ? { projection: { editedAt: content.editedAt, revision: content.editedAt } } : {}) }
  const edited = content.editedAt ? { projection: { editedAt: content.editedAt, revision: content.editedAt } } : {}
  if (content.type !== 'quote')
    return { ...projected, ...edited, contentType: 101, textElem: { content: content.text }, ...(content.type === 'forward' ? { encryptedForward: true } : {}) }
  return { ...projected, ...edited, contentType: 114, quoteElem: { text: content.text, quoteMessage: {
    clientMsgID: content.quote.id, sendID: content.quote.sender, sendTime: message.sendTime, status: 2,
    contentType: 101, textElem: { content: content.quote.snippet }, encryptedText: true,
  } } }
}

/** Metadata of the target stays its own; a control's time, sender and sequence
 * must never become the edited message's position or identity. */
export function replaceEncryptedContent (source: IMMessage, replacement: IMMessage): IMMessage {
  return { ...source, contentType: replacement.contentType, textElem: replacement.textElem,
    quoteElem: replacement.quoteElem, cardElem: replacement.cardElem, atTextElem: replacement.atTextElem,
    locationElem: replacement.locationElem, fileElem: replacement.fileElem, ex: replacement.ex,
    encryptedAttachment: replacement.encryptedAttachment, projection: replacement.projection,
    notificationElem: replacement.notificationElem, encryptedText: true }
}

export function refreshEncryptedReplies (messages: IMMessage[]): IMMessage[] {
  const byID = new Map(messages.map(message => [message.clientMsgID, message]))
  return messages.map(message => {
    if (!message.encryptedText)
      return message
    const quote = message.quoteElem?.quoteMessage ?? readReply(message)
    const current = quote && byID.get(quote.clientMsgID)
    if (!current?.encryptedText || current.sendID !== quote?.sendID || current.clientMsgID === message.clientMsgID)
      return message
    // Only refresh the visible snapshot, never add another level of nested quotes.
    const snapshot = { ...current, ex: undefined, quoteElem: undefined,
      ...(current.contentType === 114 ? { contentType: 101, textElem: { content: current.quoteElem?.text || '' } } : {}) }
    return message.quoteElem
      ? { ...message, quoteElem: { ...message.quoteElem, quoteMessage: snapshot } }
      : attachReply(message, snapshot)
  })
}
