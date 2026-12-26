import type { EncryptedAttachmentDescriptor, IMMessage } from '../domain/types'
import { ProductError } from '../shared/product-error.ts'
import type { MessageExtra } from './extras'

export type ConversationAssetKind = 'image' | 'file' | 'link'
export interface ConversationAsset {
  id: string
  kind: ConversationAssetKind
  messageID: string
  sendTime: number
  uri?: string
  title: string
  senderName?: string
  size?: number
  /** The encrypted attachment: shown and opened by decrypting it on this device. */
  media?: EncryptedAttachmentDescriptor
}
interface HistoryPage {
  messageList: IMMessage[]
  isEnd: boolean
  /** The oldest message the SDK read, to read on from; it may hold rows that could not be opened. */
  cursor?: string
}
interface AssetsPagerDependencies {
  /** The chat's history on this device, decrypted: the server's holds only ciphertext. */
  history: (conversationID: string, cursor: string) => Promise<HistoryPage>
  project: (conversationID: string, messageIDs: string[]) => Promise<Record<string, MessageExtra>>
  /** An encrypted edit's text, verified as its author's; undefined when it does not open. */
  openEdit: (conversationID: string, source: IMMessage, sealed: string, at: number) => Promise<string | undefined>
  isCurrent: () => boolean
  /** Resolves after `ms`: how long the edits are waited for (`EDITS_WAIT`). Without it, as long as they take. */
  delay?: (ms: number) => Promise<void>
  /** True when the app knows it has no connection: the edits are not asked for then. */
  offline?: () => boolean
}

export function safeExternalHttpURL (value?: string) {
  if (!value)
    return undefined
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : undefined
  } catch {
    return undefined
  }
}

/**
 * A file message's link that may be opened. The link is whatever the message carries
 * (`fileElem.sourceUrl` or `filePath`), so a received one is written by its sender: only a web
 * address passes, or a copy this device made of a file it sent, under one of `localRoots`
 * (`sentFileRoots`). Any other local path (the app's keys or databases, another app's content: URI)
 * is refused, as is a path that climbs out of its root.
 */
export function productFileURL (value: string | undefined, localRoots: readonly string[]) {
  if (value && /^(file|content|blob):/i.test(value))
    return !climbs(value) && localRoots.some(root => value.startsWith(root)) ? value : undefined
  return safeExternalHttpURL(value)
}

// A path that could lead out of its root once resolved: a "." or ".." segment (also written
// %2e) or a backslash. Decoded once, as the file system will see it; one that cannot be decoded counts too.
function climbs (value: string) {
  try {
    return /\\|(?:^|\/)\.{1,2}(?:[/?#]|$)/.test(decodeURIComponent(value))
  } catch {
    return true
  }
}

function messageText (message: IMMessage, extras: Record<string, MessageExtra>) {
  const edited = extras[message.clientMsgID]?.text ?? message.projection?.text
  if (edited !== undefined)
    return edited
  if (message.contentType === 106)
    return message.atTextElem?.text || ''
  if (message.contentType === 114)
    return message.quoteElem?.text || ''
  return message.textElem?.content || ''
}

function linksFrom (text: string) {
  const found = new Set<string>()
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const url = safeExternalHttpURL(match[0].replace(/[.,!?;:)\]}]+$/g, ''))
    if (url)
      found.add(url)
  }
  return [...found]
}

export function extractAssets (
  messages: IMMessage[],
  extras: Record<string, MessageExtra> = {}
): ConversationAsset[] {
  const assets: ConversationAsset[] = []
  for (const message of messages) {
    if (message.status !== 2 || message.contentType >= 1000 || message.contentType === 2101 || message.encryptedUnavailable)
      continue
    const senderName = message.senderNickname || message.sendID
    const id = message.clientMsgID
    const sendTime = message.sendTime || message.createTime || 0
    // Every chat is end-to-end encrypted: a photo or file is an encrypted attachment, opened here.
    const media = message.encryptedAttachment
    if (media?.kind === 'image')
      assets.push({ id: `image:${id}`, kind: 'image', messageID: id, sendTime, senderName, media, title: media.name || '' })
    if (media?.kind === 'file')
      assets.push({ id: `file:${id}`, kind: 'file', messageID: id, sendTime, senderName, media, title: media.name || '', size: media.size })
    if ([101, 106, 114].includes(message.contentType))
      for (const uri of linksFrom(messageText(message, extras)))
        assets.push({ id: `link:${id}:${uri}`, kind: 'link', messageID: id, sendTime, senderName, uri, title: uri })
  }
  return assets
}

/** How long a page waits for the chat server's edits before showing links as first written. */
export const EDITS_WAIT = 1500

export function createAssetsPager (dependencies: AssetsPagerDependencies) {
  let cursor = ''
  let done = false
  const seenMessageIDs = new Set<string>()
  const seenCursors = new Set<string>()
  // The server's edits did not come in time once: the next pages do not wait for them again.
  let editsMissed = false
  const loadEdits = async (conversationID: string, ids: string[]) => {
    if (!ids.length || editsMissed || dependencies.offline?.())
      return {}
    const missed = {} as Record<string, MessageExtra>
    const reading = dependencies.project(conversationID, ids).catch(() => missed)
    const extras = await (dependencies.delay
      ? Promise.race([reading, dependencies.delay(EDITS_WAIT).then(() => missed)])
      : reading)
    if (extras === missed)
      editsMissed = true
    return extras === missed ? {} : extras
  }
  return {
    async loadNext (conversationID: string): Promise<{ assets: ConversationAsset[], done: boolean }> {
      if (!dependencies.isCurrent())
        throw new ProductError('assets.pageChanged')
      if (done)
        return { assets: [], done: true }
      const requestedCursor = cursor
      const page = await dependencies.history(conversationID, requestedCursor)
      if (!dependencies.isCurrent())
        throw new ProductError('assets.pageChanged')
      const messages = page.messageList || []
      if (!messages.length) {
        if (!page.isEnd)
          throw new ProductError('assets.noLocalPage')
        done = true
        return { assets: [], done }
      }
      const ordered = [...messages].sort((left, right) =>
        (left.sendTime || left.createTime || 0) - (right.sendTime || right.createTime || 0) ||
        (left.seq || 0) - (right.seq || 0) || left.clientMsgID.localeCompare(right.clientMsgID)
      )
      const nextCursor = page.cursor || ordered[0]?.clientMsgID
      if (!page.isEnd && (!nextCursor || nextCursor === requestedCursor || seenCursors.has(nextCursor)))
        throw new ProductError('assets.cursorStuck')
      const unique = [...new Map(messages
        .filter(message => message.clientMsgID && !seenMessageIDs.has(message.clientMsgID))
        .map(message => [message.clientMsgID, message])).values()]
      const textIDs = unique
        .filter(message => message.status === 2 && message.contentType < 1000 && [101, 106, 114].includes(message.contentType))
        .map(message => message.clientMsgID)
      // Edits are kept by chat's server; the messages themselves are on this device. Without the
      // server (a slow or broken connection) the page still shows them, with links as first written,
      // as the chat does until it has the edits.
      // Waited for only so long: offline the read hung, and the page stayed on 正在加载 (2026-12-12).
      const extras: Record<string, MessageExtra> = await loadEdits(conversationID, textIDs)
      if (!dependencies.isCurrent())
        throw new ProductError('assets.pageChanged')
      // An encrypted edit comes sealed; its links are those of the text it opens to, as in the chat.
      await Promise.all(Object.entries(extras).map(async ([id, extra]) => {
        const source = extra.cipher && extra.editedAt ? unique.find(message => message.clientMsgID === id && message.encryptedText) : undefined
        if (!source)
          return
        const text = await dependencies.openEdit(conversationID, source, extra.cipher!, extra.editedAt!).catch(() => undefined)
        extras[id] = { ...extra, text }
      }))
      if (!dependencies.isCurrent())
        throw new ProductError('assets.pageChanged')
      const assets = extractAssets(unique, extras)
      unique.forEach(message => seenMessageIDs.add(message.clientMsgID))
      if (page.isEnd) {
        done = true
      } else {
        cursor = nextCursor
        seenCursors.add(nextCursor)
      }
      return { assets, done }
    },
  }
}
