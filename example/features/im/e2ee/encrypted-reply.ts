import type { IMMessage } from '../domain/types'
import { attachReply, readReply } from '../messages/composer.ts'
import { validEncryptionID } from './identity.ts'

type AttachmentKind = NonNullable<IMMessage['quotedAttachmentKind']>
const attachmentKinds: readonly AttachmentKind[] = ['image', 'video', 'voice', 'file']

/**
 * What a reply carries of the message it quotes, inside the sealed body: enough to show the quote
 * when that message is not loaded on the reader's device. `name`: what its author was called then;
 * `kind`: the kind of file it was (its `snippet` is then the file's name).
 */
export interface EncryptedReply { id: string, sender: string, snippet: string, name?: string, kind?: AttachmentKind }

export function parseEncryptedReply (value: unknown): EncryptedReply | undefined {
  if (value === undefined)
    return
  if (!value || typeof value !== 'object')
    throw new Error('Invalid encrypted reply')
  const reply = value as Partial<EncryptedReply>
  if (typeof reply.id !== 'string' || !reply.id || reply.id.length > 256 ||
    !validEncryptionID(reply.sender) ||
    typeof reply.snippet !== 'string' || reply.snippet.length > 512 ||
    (reply.name !== undefined && (typeof reply.name !== 'string' || reply.name.length > 256)) ||
    (reply.kind !== undefined && !attachmentKinds.includes(reply.kind)))
    throw new Error('Invalid encrypted reply')
  return { id: reply.id, sender: reply.sender, snippet: reply.snippet,
    ...(reply.name ? { name: reply.name } : {}), ...(reply.kind ? { kind: reply.kind } : {}) }
}

export function encryptedReplyOf (message: IMMessage): EncryptedReply | undefined {
  const source = message.contentType === 114 ? message.quoteElem?.quoteMessage : readReply(message)
  if (!source)
    return
  const snippet = source.quoteElem?.text ?? source.textElem?.content ?? source.atTextElem?.text ??
    source.cardElem?.nickname ?? source.locationElem?.description ?? source.encryptedAttachment?.name ?? source.fileElem?.fileName ?? ''
  const kind = source.encryptedAttachment?.kind ?? source.quotedAttachmentKind
  return parseEncryptedReply({ id: source.clientMsgID, sender: source.sendID, snippet: snippet.slice(0, 512),
    ...(source.senderNickname ? { name: source.senderNickname.slice(0, 256) } : {}), ...(kind ? { kind } : {}) })
}

/** The quoted message as the reply describes it, until the message itself is loaded (`refreshEncryptedReplies`). */
export function encryptedReplySnapshot (reply: EncryptedReply, sendTime: number): IMMessage {
  const base = { clientMsgID: reply.id, sendID: reply.sender, sendTime, status: 2, encryptedText: true as const,
    ...(reply.name ? { senderNickname: reply.name } : {}) }
  return reply.kind
    ? { ...base, contentType: 105, fileElem: { fileName: reply.snippet }, quotedAttachmentKind: reply.kind }
    : { ...base, contentType: 101, textElem: { content: reply.snippet } }
}

export function projectEncryptedReply (message: IMMessage, reply?: EncryptedReply): IMMessage {
  return reply ? attachReply(message, encryptedReplySnapshot(reply, message.sendTime)) : message
}
