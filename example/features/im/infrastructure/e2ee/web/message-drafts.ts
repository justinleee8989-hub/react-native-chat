import type { ContactCard, EncryptedAttachmentDescriptor, IMMessage, LocationInput, MediaInput } from '../../../domain/types.ts'
import { encryptedReplyOf } from '../../../e2ee/encrypted-reply.ts'
import { validEncryptionID } from '../../../e2ee/identity.ts'
import { encryptedAttachment, messageContent } from '../../../e2ee/message-content.ts'
import { parseMessageControl, type MessageControl } from '../../../e2ee/message-control.ts'
import { ProductError } from '../../../shared/product-error.ts'
import { voiceFileName } from '../attachment-name.ts'
import { prepareText } from '../group-keys/chat.ts'

/** Display-only drafts. The OpenIM SDK never sees these plaintext values; only
 * the encrypted delivery adapter creates its empty custom-message shell.
 */
export function createWebMessageDrafts (self: string, current: () => boolean) {
  if (!validEncryptionID(self))
    throw new Error('Invalid signed-in account')
  const create = (fields: Partial<IMMessage>): IMMessage => {
    if (!current())
      throw new ProductError('session.changedResend')
    const now = Date.now()
    return { ...fields, clientMsgID: crypto.randomUUID().replace(/-/g, ''), sendID: self, createTime: now, sendTime: now, status: 1, contentType: fields.contentType ?? 101, encryptedText: true }
  }
  const validated = (fields: Partial<IMMessage>) => {
    const message = create(fields)
    messageContent(prepareText(message))
    return message
  }
  return {
    media (input: MediaInput) {
      const media = structuredClone(input)
      if (!['image', 'video', 'file', 'audio'].includes(media.type) || typeof media.uri !== 'string')
        throw new ProductError('e2ee.messageUnsupported')
      return create({ contentType: 105, protectedUpload: media, fileElem: { fileName: media.name ?? (media.type === 'audio' ? voiceFileName(media.mimeType ?? '') : 'attachment') } })
    },
    text (text: string, quote?: IMMessage, forward = false) {
      if (typeof text !== 'string' || !text.trim() || text.length > 65536)
        throw new ProductError('e2ee.messageUnsupported')
      if (quote) {
        const fixed = structuredClone(quote)
        encryptedReplyOf({ ...create({}), contentType: 114, quoteElem: { text, quoteMessage: fixed } })
        return validated({ contentType: 114, quoteElem: { text, quoteMessage: fixed } })
      }
      return validated({ textElem: { content: text }, encryptedForward: forward || undefined })
    },
    card: (card: ContactCard) => validated({ contentType: 108, cardElem: structuredClone(card) }),
    location: (location: LocationInput) => validated({ contentType: 109, locationElem: structuredClone(location) }),
    mention (text: string, members: { userID: string, nickname?: string }[]) {
      return validated({ contentType: 106, atTextElem: { text, atUserList: members.map(item => item.userID),
        atUsersInfo: members.map(item => ({ atUserID: item.userID, groupNickname: item.nickname || item.userID })) } })
    },
    control (value: MessageControl) {
      const control = parseMessageControl({ ...value, v: 1 })
      if (!control)
        throw new ProductError('e2ee.messageUnsupported')
      return validated({ contentType: 110, protectedControl: control })
    },
    structuredForward (input: IMMessage) {
      if (![106, 108, 109].includes(input.contentType))
        throw new ProductError('e2ee.messageUnsupported')
      const value = structuredClone(input)
      return validated({ contentType: value.contentType, cardElem: value.cardElem, locationElem: value.locationElem, atTextElem: value.atTextElem, encryptedForward: true })
    },
    mediaForward (input: EncryptedAttachmentDescriptor) {
      const media = structuredClone(input)
      encryptedAttachment({ v: 1, type: media.kind ?? 'file', media })
      return create({ contentType: 105, encryptedAttachment: media, encryptedForward: true, fileElem: { fileName: media.name, fileSize: media.size } })
    },
  }
}
