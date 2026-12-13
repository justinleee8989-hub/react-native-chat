import type { Conversation, GroupMessageReadInfo, IMMessage, ServerConfig } from '../../domain/types'
import { ProductError } from '../../shared/product-error.ts'

interface SnapshotStorage {
  getItem: (key: string) => Promise<string | null>
  setItem: (key: string, value: string) => Promise<unknown>
  removeItem: (key: string) => Promise<unknown>
}
/** Read counts of this user's group messages, by conversation and message (`messageReadInfo`). */
export type SavedReadInfo = Record<string, Record<string, GroupMessageReadInfo>>
export interface HomeSnapshot { userID: string, version: 1, savedAt: number, conversations: Conversation[], readInfo?: SavedReadInfo }
/** The read counts kept per conversation: the chat shows the one under the latest own message. */
const MAX_READ_INFO = 8
const count = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
/**
 * The read counts of the conversations kept, at most `MAX_READ_INFO` each, the last asked first.
 * Only the counts the chat server gave (`messageReadInfo`): the SDK keeps none for the sender, and
 * without them a restart offline showed 0 人已读 under a message others had read (2026-12-12).
 */
function snapshotReadInfo (readInfo: SavedReadInfo | undefined, conversations: { conversationID: string }[]): SavedReadInfo | undefined {
  if (!readInfo || typeof readInfo !== 'object')
    return
  const kept: SavedReadInfo = {}
  for (const { conversationID } of conversations) {
    const entries = Object.entries(readInfo[conversationID] || {})
      .filter(([id, info]) => typeof id === 'string' && id.length <= 256 && info && count(info.readCount) && count(info.unreadCount))
      .slice(-MAX_READ_INFO)
    if (entries.length)
      kept[conversationID] = Object.fromEntries(entries.map(([id, info]) => [id, { readCount: info.readCount, unreadCount: info.unreadCount }]))
  }
  return Object.keys(kept).length ? kept : undefined
}
const MAX_PREVIEW = 4096
/** The list shows one line of it: a long text is kept as its start. */
const PREVIEW_TEXT = 512
const shorten = (text: unknown) => typeof text === 'string' && text.length > PREVIEW_TEXT
  // By characters, not UTF-16 units: an emoji cut in half would show as a broken glyph.
  ? Array.from(text).slice(0, PREVIEW_TEXT).join('')
  : text
/**
 * The decrypted preview, as the list shows it: the storage given is sealed (`sealed-storage`). One
 * too long to keep (a long message) is kept shortened: its text cut, its ciphertext and the message it
 * quotes left out (the list shows none of them), so the row has its preview at once on the next start;
 * only one still too long goes without (`snapshotTime` keeps the row's place).
 */
function snapshotPreview (latestMsg: string | undefined): string | undefined {
  if (!latestMsg || latestMsg.length <= MAX_PREVIEW)
    return latestMsg || undefined
  try {
    const message = JSON.parse(latestMsg) as IMMessage
    if (!message || typeof message !== 'object')
      return
    const shortened: IMMessage = {
      ...message,
      // A decrypted message still carries its ciphertext, as long as its text: the list reads the text.
      customElem: undefined,
      ...(message.encryptedControl?.text !== undefined ? { encryptedControl: { ...message.encryptedControl, text: shorten(message.encryptedControl.text) as string } } : {}),
      ...(message.textElem ? { textElem: { ...message.textElem, content: shorten(message.textElem.content) as string } } : {}),
      ...(message.atTextElem ? { atTextElem: { ...message.atTextElem, text: shorten(message.atTextElem.text) as string } } : {}),
      ...(message.quoteElem ? { quoteElem: { text: shorten(message.quoteElem.text) } as IMMessage['quoteElem'] } : {}),
      ...(message.projection ? { projection: { ...message.projection, text: shorten(message.projection.text) as string | undefined } } : {}),
    }
    const value = JSON.stringify(shortened)
    return value.length <= MAX_PREVIEW ? value : undefined
  } catch {
    return undefined
  }
}
/** When the last message was sent: a cached row whose preview was too long keeps its place by it. */
function snapshotTime (item: Conversation): number | undefined {
  if (Number.isFinite(item.snapshotTime))
    return item.snapshotTime
  try {
    const latest = item.latestMsg ? JSON.parse(item.latestMsg) as { sendTime?: unknown, createTime?: unknown } : undefined
    const time = latest?.sendTime || latest?.createTime
    return typeof time === 'number' && Number.isFinite(time) && time > 0 ? time : undefined
  } catch {
    return undefined
  }
}

const MAX_HOME_CONVERSATIONS = 200
const MAX_HOME_CHARACTERS = 2_000_000
const keyFor = (userID: string, config: ServerConfig) =>
  `openim-home-v1:${JSON.stringify([userID, config.api, config.ws, config.chat])}`

/**
 * What the home list showed, shown again at once on the next start while the SDK signs in. Only
 * the list: credentials and message history never enter it. Give it sealed storage: its previews are
 * the decrypted last messages.
 */
export function createHomeSnapshots (storage: SnapshotStorage) {
  let writes = Promise.resolve()
  const enqueue = (work: () => Promise<unknown>, required = false) => {
    const result = writes.then(work).then(() => {})
    // Keep the queue usable after an error, but required mutations must observe failure.
    writes = result.catch(() => {})
    return required ? result : writes
  }
  return {
    async load (userID: string, config: ServerConfig): Promise<HomeSnapshot | undefined> {
      try {
        const raw = await storage.getItem(keyFor(userID, config))
        if (!raw || raw.length > MAX_HOME_CHARACTERS)
          return
        const value = JSON.parse(raw) as HomeSnapshot
        if (value.userID !== userID || value.version !== 1 || !Number.isFinite(value.savedAt) || Date.now() - value.savedAt > 7 * 86400_000 || !Array.isArray(value.conversations) || value.conversations.length > MAX_HOME_CONVERSATIONS)
          return
        if (!value.conversations.every(item => item && typeof item.conversationID === 'string' && typeof item.showName === 'string' && Number.isFinite(item.unreadCount) && Number.isFinite(item.conversationType)))
          return
        return { ...value, conversations: value.conversations.map(item => ({ ...item, latestMsg: snapshotPreview(item.latestMsg),
          snapshotTime: Number.isFinite(item.snapshotTime) ? item.snapshotTime : undefined })),
        readInfo: snapshotReadInfo(value.readInfo, value.conversations) }
      } catch {
        // A missing/corrupt cache must never stop login or SDK recovery.
        return
      }
    },
    save (userID: string, config: ServerConfig, conversations: Conversation[], options?: { required?: boolean, readInfo?: SavedReadInfo }) {
      const snapshot: HomeSnapshot = {
        userID,
        version: 1,
        savedAt: Date.now(),
        conversations: conversations.slice(0, MAX_HOME_CONVERSATIONS).map(item => ({
          conversationID: item.conversationID,
          conversationType: item.conversationType,
          userID: item.userID,
          groupID: item.groupID,
          showName: item.showName.slice(0, 256),
          faceURL: item.faceURL,
          unreadCount: item.unreadCount,
          isPinned: item.isPinned,
          recvMsgOpt: item.recvMsgOpt,
          ex: (item.ex?.length || 0) <= 4096 ? item.ex : undefined,
          // Bound the preview as well as the number of rows; attachment bodies can be large.
          latestMsg: snapshotPreview(item.latestMsg),
          // Its time as well: a preview too long to keep is dropped, and the row keeps its place by it.
          snapshotTime: snapshotTime(item),
        })),
        readInfo: snapshotReadInfo(options?.readInfo, conversations.slice(0, MAX_HOME_CONVERSATIONS)),
      }
      const value = JSON.stringify(snapshot)
      return enqueue(async () => {
        const key = keyFor(userID, config)
        try {
          if (value.length > MAX_HOME_CHARACTERS) {
            if (options?.required)
              await storage.removeItem(key)
            return
          }
          await storage.setItem(key, value)
        } catch (error) {
          if (!options?.required)
            throw error
          // After delete/clear, no snapshot is safer than a stale one. Removing also
          // frees quota if overwriting failed because storage is full.
          try {
            await storage.removeItem(key)
          } catch {
            throw new ProductError('snapshot.clearFailed')
          }
        }
      }, options?.required)
    },
    remove (userID: string, config: ServerConfig, options?: { required?: boolean }) {
      return enqueue(() => storage.removeItem(keyFor(userID, config)), options?.required)
    },
  }
}
