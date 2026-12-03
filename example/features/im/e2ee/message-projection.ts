import { withForwardOrigin } from '../domain/forward-origin.ts'
import type { IMMessage } from '../domain/types'
import { attachReply, readReply } from '../messages/composer.ts'
import { projectEncryptedReply } from './encrypted-reply.ts'
import type { parseEncryptedContent } from './message-content'
import { projectStructuredContent } from './structured-content.ts'

export function projectEncryptedContent (message: IMMessage, content: ReturnType<typeof parseEncryptedContent>, self: string): IMMessage {
  return content.origin ? { ...projectBody(message, content, self), ex: withForwardOrigin(undefined, content.origin) } : projectBody(message, content, self)
}

function projectBody (message: IMMessage, content: ReturnType<typeof parseEncryptedContent>, self: string): IMMessage {
  const projected = projectEncryptedReply({ ...message, encryptedText: true, encryptedUnavailable: undefined,
    textElem: undefined, quoteElem: undefined, cardElem: undefined, locationElem: undefined,
    atTextElem: undefined, fileElem: undefined, pictureElem: undefined, soundElem: undefined, videoElem: undefined,
    ex: undefined, projection: undefined, notificationElem: undefined, encryptedAttachment: undefined,
    encryptedForward: undefined, encryptedControl: undefined, protectedUpload: undefined,
  }, content.reply)
  // A control also reads as what it did, for the chat list's preview of the latest message.
  if (content.type === 'edit')
    return { ...projected, contentType: 101, textElem: { content: content.text },
      encryptedControl: { target: content.target, type: 'edit', text: content.text, at: message.sendTime } }
  if (content.type === 'revoke')
    return { ...projected, contentType: 2101, notificationElem: { detail: JSON.stringify({ revokedBySelf: message.sendID === self }) },
      encryptedControl: { target: content.target, type: 'revoke', at: message.sendTime } }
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

/** A verified edit of `source` (opened from chat's sealed record), in the form the runtime applies. */
export function encryptedEditControl (source: Pick<IMMessage, 'clientMsgID' | 'sendID'>, text: string, at: number): IMMessage {
  return { clientMsgID: `edit/${source.clientMsgID}/${at}`, sendID: source.sendID, contentType: 101, status: 2, sendTime: at,
    encryptedText: true, encryptedControl: { target: source.clientMsgID, type: 'edit', text, at } } as IMMessage
}

/** An encrypted message as a revocation leaves it: the tip, and none of what it said. */
export function revokedEncryptedMessage (source: IMMessage, detail: string): IMMessage {
  return { ...source, contentType: 2101, textElem: undefined, quoteElem: undefined, atTextElem: undefined, cardElem: undefined,
    locationElem: undefined, fileElem: undefined, pictureElem: undefined, soundElem: undefined, videoElem: undefined,
    encryptedAttachment: undefined, projection: undefined, encryptedText: true, notificationElem: { detail } }
}

/**
 * The target as its author's edits and revocations leave it. Controls from anyone else are ignored;
 * a revocation wins over every edit, and of the edits the latest (then the larger ID) wins.
 */
export function applyEncryptedControls (source: IMMessage, controls: IMMessage[], self: string): IMMessage {
  const own = controls.filter(control => control.encryptedControl?.target === source.clientMsgID && control.sendID === source.sendID)
  if (own.some(control => control.encryptedControl?.type === 'revoke'))
    return revokedEncryptedMessage(source, JSON.stringify({ revokedBySelf: source.sendID === self }))
  const edit = own.filter(control => control.encryptedControl?.type === 'edit' && control.encryptedControl.text)
    .sort((a, b) => (b.encryptedControl!.at - a.encryptedControl!.at) || (a.clientMsgID < b.clientMsgID ? 1 : -1))[0]?.encryptedControl
  if (!edit?.text || source.contentType === 2101)
    return source
  const edited = { ...source, projection: { editedAt: edit.at, revision: edit.at }, encryptedText: true as const }
  if (source.contentType === 101)
    return { ...edited, textElem: { content: edit.text } }
  if (source.contentType === 114 && source.quoteElem)
    return { ...edited, quoteElem: { ...source.quoteElem, text: edit.text } }
  if (source.contentType === 106 && source.atTextElem)
    return { ...edited, atTextElem: { ...source.atTextElem, text: edit.text } }
  return source
}
