import type { EncryptedAttachmentDescriptor } from '../domain/types.ts'
import { parseEncryptedReply, type EncryptedReply } from './encrypted-reply.ts'
import { parseMessageControl, type MessageControl } from './message-control.ts'
import { parseStructuredContent, type StructuredContent } from './structured-content.ts'

export type EncryptedAttachmentKind = 'image' | 'video' | 'file' | 'voice'

type EncryptedQuote = EncryptedReply

type EncryptedTextContent =
  | { type: 'text' | 'forward', text: string }
  | { type: 'quote', text: string, quote: EncryptedQuote }

export type EncryptedContent = (
  | MessageControl
  | { type: 'revoked' }
  | EncryptedTextContent
  | StructuredContent
  | { type: EncryptedAttachmentKind | 'forward', media: EncryptedAttachmentDescriptor }
) & { reply?: EncryptedReply, editedAt?: number, origin?: ForwardOrigin }

/** Who wrote a saved copy (收藏夹 says 转发自 them). Inside the body, so the server never sees it. */
export type ForwardOrigin = { userID: string, name: string }

export function parseForwardOrigin (value: unknown): ForwardOrigin | undefined {
  if (value === undefined)
    return undefined
  const origin = value as Partial<ForwardOrigin> | null
  if (!origin || typeof origin !== 'object' || typeof origin.userID !== 'string' || typeof origin.name !== 'string' ||
    !origin.name || origin.name.length > 256 || origin.userID.length > 128)
    throw new Error('Invalid encrypted forward origin')
  return { userID: origin.userID, name: origin.name }
}

export type PreparedMessage = { clientMsgID: string, createTime: number, text: string, content?: StructuredContent | MessageControl, quote?: EncryptedQuote, forward?: true }

export function messageContent (message: PreparedMessage): EncryptedContent {
  if (message.content) {
    const content = parseMessageControl({ ...message.content, v: 1 }) ?? parseStructuredContent({ ...message.content, v: 1 })
    if (!content)
      throw new Error('Invalid encrypted structured payload')
    return { ...content, ...(message.forward ? { forward: true } : {}), ...(message.quote ? { reply: parseEncryptedReply(message.quote) } : {}) }
  }
  return message.quote
    ? { type: 'quote', text: message.text, quote: message.quote }
    : { type: message.forward ? 'forward' : 'text', text: message.text }
}

export function parseEncryptedContent (payload: unknown): EncryptedContent {
  const content = parseEncryptedBody(payload)
  const reply = parseEncryptedReply((payload as { reply?: unknown }).reply)
  const editedAt = (payload as { editedAt?: unknown }).editedAt
  if (editedAt !== undefined && (typeof editedAt !== 'number' || !Number.isSafeInteger(editedAt) || editedAt <= 0))
    throw new Error('Invalid encrypted edit timestamp')
  const origin = parseForwardOrigin((payload as { origin?: unknown }).origin)
  return { ...content, ...(reply ? { reply } : {}), ...(typeof editedAt === 'number' ? { editedAt } : {}), ...(origin ? { origin } : {}) }
}

function parseEncryptedBody (payload: unknown): EncryptedContent {
  const control = parseMessageControl(payload)
  if (control)
    return control
  if (payload && typeof payload === 'object' && 'v' in payload && payload.v === 1 && 'type' in payload && payload.type === 'revoked')
    return { type: 'revoked' }
  const structured = parseStructuredContent(payload)
  if (structured)
    return structured
  if (payload && typeof payload === 'object' && 'type' in payload) {
    if (isAttachmentKind(payload.type))
      return encryptedAttachment(payload)
    if (payload.type === 'forward' && 'media' in payload && 'v' in payload && payload.v === 1 && isAttachmentDescriptor(payload.media))
      return { type: 'forward', media: payload.media }
  }
  if (!payload || typeof payload !== 'object' || !('v' in payload) || payload.v !== 1 ||
    !('text' in payload) || typeof payload.text !== 'string' || !('type' in payload))
    throw new Error('Invalid encrypted text payload')
  if (payload.type === 'text' || payload.type === 'forward')
    return { type: payload.type, text: payload.text }
  if (payload.type === 'quote' && 'quote' in payload && payload.quote && typeof payload.quote === 'object') {
    const quote = payload.quote as Partial<EncryptedQuote>
    const parsed = parseEncryptedReply(quote)
    if (parsed)
      return { type: 'quote', text: payload.text, quote: parsed }
  }
  throw new Error('Invalid encrypted quote payload')
}

function isAttachmentKind (type: unknown): type is EncryptedAttachmentKind {
  return type === 'image' || type === 'video' || type === 'file' || type === 'voice'
}

function isAttachmentDescriptor (value: unknown): value is EncryptedAttachmentDescriptor {
  if (!value || typeof value !== 'object')
    return false
  const media = value as Partial<EncryptedAttachmentDescriptor>
  return typeof media.url === 'string' && /^https?:\/\/[^\s]+$/.test(media.url) &&
    (media.thumb === undefined || (typeof media.thumb === 'string' && /^https?:\/\/[^\s]+$/.test(media.thumb))) &&
    (media.thumbSize === undefined || (typeof media.thumbSize === 'number' && Number.isSafeInteger(media.thumbSize) && media.thumbSize >= 0 && media.thumbSize <= 2 * 1024 * 1024)) &&
    (media.thumbPurpose === undefined || media.thumbPurpose === 'thumbnail' || media.thumbPurpose === 'cover') &&
    (media.kind === undefined || isAttachmentKind(media.kind)) &&
    typeof media.key === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(media.key) &&
    typeof media.noncePrefix === 'string' && /^[A-Za-z0-9+/]{11}=$/.test(media.noncePrefix) &&
    typeof media.name === 'string' && typeof media.mime === 'string' &&
    typeof media.size === 'number' && Number.isSafeInteger(media.size) && media.size >= 0 &&
    [media.width, media.height, media.duration].every(dimension => typeof dimension === 'number' && Number.isFinite(dimension) && dimension >= 0)
}

export function encryptedAttachment (payload: unknown): { type: EncryptedAttachmentKind, media: EncryptedAttachmentDescriptor } {
  if (!payload || typeof payload !== 'object' || !('v' in payload) || payload.v !== 1 ||
    !('type' in payload) || !isAttachmentKind(payload.type) || !('media' in payload) || !isAttachmentDescriptor(payload.media))
    throw new Error('Invalid encrypted attachment payload')
  // Native voice notes sent before recordings carried a MIME type say application/octet-stream,
  // which every protected player refuses; the app's recorder always writes AAC in MP4.
  if (payload.type === 'voice' && !payload.media.mime.startsWith('audio/'))
    return { type: payload.type, media: { ...payload.media, mime: 'audio/mp4' } }
  return { type: payload.type, media: payload.media }
}
