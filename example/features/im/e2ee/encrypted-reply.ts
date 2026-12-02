import type { IMMessage } from '../domain/types'
import { attachReply, readReply } from '../messages/composer.ts'
import { validEncryptionID } from './identity.ts'

export interface EncryptedReply { id: string, sender: string, snippet: string }

export function parseEncryptedReply (value: unknown): EncryptedReply | undefined {
  if (value === undefined)
    return
  if (!value || typeof value !== 'object')
    throw new Error('Invalid encrypted reply')
  const reply = value as Partial<EncryptedReply>
  if (typeof reply.id !== 'string' || !reply.id || reply.id.length > 256 ||
    !validEncryptionID(reply.sender) ||
    typeof reply.snippet !== 'string' || reply.snippet.length > 512)
    throw new Error('Invalid encrypted reply')
  return { id: reply.id, sender: reply.sender, snippet: reply.snippet }
}

export function encryptedReplyOf (message: IMMessage): EncryptedReply | undefined {
  const source = message.contentType === 114 ? message.quoteElem?.quoteMessage : readReply(message)
  if (!source)
    return
  const snippet = source.quoteElem?.text ?? source.textElem?.content ?? source.atTextElem?.text ??
    source.cardElem?.nickname ?? source.locationElem?.description ?? source.encryptedAttachment?.name ?? source.fileElem?.fileName ?? ''
  return parseEncryptedReply({ id: source.clientMsgID, sender: source.sendID, snippet: snippet.slice(0, 512) })
}

export function projectEncryptedReply (message: IMMessage, reply?: EncryptedReply): IMMessage {
  return reply ? attachReply(message, {
    clientMsgID: reply.id, sendID: reply.sender, contentType: 101,
    sendTime: message.sendTime, status: 2, textElem: { content: reply.snippet }, encryptedText: true,
  }) : message
}
