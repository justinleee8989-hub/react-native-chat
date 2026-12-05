import type { IMessage, ChatListItem } from '@kesha-antonov/react-native-chat'
import { signalSummary } from '../calls/signaling.ts'
import type { MessageKey, Translate } from '../i18n/translate.ts'
import { readReply } from '../messages/composer.ts'
import { applyExtras } from '../messages/extras.ts'
import { parseAutoDeleteNotice } from './auto-delete.ts'
import { isConversationArchived } from './conversation-archive.ts'
import { parseGroupInvitation } from './group-invitation.ts'
import { isSavedConversation } from './saved-messages.ts'
import type { Conversation, EncryptedAttachmentDescriptor, IMMessage } from './types'

/** A group invitation reads as one in previews and the chat list, not as its wire text. */
function invitationSummary (text: string, tr: Translate) {
  const invitation = parseGroupInvitation(text)
  return invitation ? tr('preview.groupInvitation', { name: invitation.name || invitation.groupID }) : undefined
}

/** Whether two descriptors name the same file the same way: every field is a plain value. */
function sameAttachment (a: EncryptedAttachmentDescriptor, b: EncryptedAttachmentDescriptor) {
  const keys = Object.keys(a) as (keyof EncryptedAttachmentDescriptor)[]
  return keys.length === Object.keys(b).length && keys.every(key => a[key] === b[key])
}

export function mergeMessages (current: IMMessage[], incoming: IMMessage[]): IMMessage[] {
  const byID = new Map(current.map(message => [message.clientMsgID, message]))
  for (const message of incoming) {
    if (!message.clientMsgID)
      continue
    const previous = byID.get(message.clientMsgID)
    const merged = { ...previous, ...message }
    // A message read again (a page of history fetched to find a message's place for an edit, a
    // sync) comes with a new descriptor for the same file. The row opens its file again for a new
    // one, which blanked previews and stopped a video for seconds: the same file keeps the old.
    if (previous?.encryptedAttachment && message.encryptedAttachment && sameAttachment(previous.encryptedAttachment, message.encryptedAttachment))
      merged.encryptedAttachment = previous.encryptedAttachment
    byID.set(message.clientMsgID, merged)
  }
  return [...byID.values()].sort(compareNewestFirst)
}

/**
 * Newest first. OpenIM gives every message stored in one batch the same send time,
 * so the server's sequence orders them; at an equal time a message the server has
 * not yet sequenced counts as newer.
 */
export function compareNewestFirst (a: IMMessage, b: IMMessage) {
  return b.sendTime - a.sendTime || (b.seq ? 0 : 1) - (a.seq ? 0 : 1) || (b.seq ?? 0) - (a.seq ?? 0)
    || b.clientMsgID.localeCompare(a.clientMsgID)
}
export function belongsToConversation (
  message: IMMessage,
  conversation: Conversation,
  self: string
) {
  if (conversation.groupID)
    return message.groupID === conversation.groupID
  return (
    !message.groupID &&
    (message.sendID === conversation.userID ||
      (message.sendID === self && message.recvID === conversation.userID))
  )
}
const notices: Record<number, MessageKey> = {
  1201: 'notice.friendAdded', 1501: 'notice.groupCreated', 1502: 'notice.groupInfoUpdated',
  1504: 'notice.memberQuit', 1507: 'notice.ownerTransferred', 1508: 'notice.memberKicked',
  1509: 'notice.membersInvited', 1510: 'notice.memberJoined', 1511: 'notice.groupDismissed',
  1512: 'notice.memberMuted', 1513: 'notice.memberUnmuted', 1514: 'notice.groupMuted',
  1515: 'notice.groupUnmuted', 1519: 'notice.announcementUpdated', 1520: 'notice.groupNameUpdated',
  1701: 'notice.burnAfterReading',
}

function autoDeleteTimeKey (seconds: number): MessageKey {
  return seconds >= 2592000 ? 'autoDelete.month' : seconds >= 604800 ? 'autoDelete.week' : 'autoDelete.day'
}

/** The chat library's view of a message; every word it adds (notices, previews) is in `tr`'s language.
 * `selfID`: this account, so its own recalls read 你撤回了… even when the SDK's record names it. */
export function toMessage (message: IMMessage, tr: Translate, selfID?: string): IMessage {
  const key = notices[message.contentType]
  let notice = key ? tr(key) : undefined
  if (message.contentType === 2101) {
    let detail: { revokerID?: string, revokerNickname?: string, revokedBySelf?: boolean } = {}
    try {
      detail = JSON.parse(message.notificationElem?.detail || '{}')
    } catch { /* Old SDK records may have no structured revocation detail. */ }
    // A one-to-one chat has only the other person, so it names no one: 对方撤回了…
    notice = detail.revokedBySelf || (!!selfID && detail.revokerID === selfID)
      ? tr('notice.revokedBySelf')
      : message.groupID && (detail.revokerNickname || message.senderNickname)
        ? tr('notice.revoked', { name: detail.revokerNickname || message.senderNickname! })
        : tr('notice.revokedByPeer')
  }
  const autoDelete = message.contentType === 101 ? parseAutoDeleteNotice(message.textElem?.content ?? '') : undefined
  if (autoDelete) {
    const name = message.senderNickname || message.sendID || tr('notice.someone')
    notice = autoDelete.seconds
      ? tr('autoDelete.noticeOn', { name, time: tr(autoDeleteTimeKey(autoDelete.seconds)) })
      : tr('autoDelete.noticeOff', { name })
  }
  if (notice)
    return { _id: message.clientMsgID, text: notice, system: true,
      createdAt: new Date(message.sendTime || message.createTime || Date.now()), user: { _id: 'system' } }
  const quoted = message.quoteElem?.quoteMessage || readReply(message)
  // A photo for an encrypted chat is a file named after it until it is uploaded; failed, it stayed
  // one (43.png and a file icon). The photo is on this device: it shows as the photo meanwhile.
  const uploadingPhoto = message.protectedUpload?.type === 'image' ? message.protectedUpload : undefined
  const imageDimensions = uploadingPhoto
    ? { imageWidth: uploadingPhoto.width, imageHeight: uploadingPhoto.height }
    : { imageWidth: message.pictureElem?.sourcePicture?.width, imageHeight: message.pictureElem?.sourcePicture?.height }
  return applyExtras({
    ...imageDimensions,
    _id: message.clientMsgID,
    replyMessage: quoted ? toMessage({ ...quoted,
      ...(quoted.contentType === 114 ? { contentType: 101, textElem: { content: quoted.quoteElem?.text || '' } } : {}),
      quoteElem: undefined, ex: undefined }, tr) : undefined,
    text:
      message.contentType === 106
        ? (message.atTextElem?.text ?? '')
        : message.contentType === 114
          ? (message.quoteElem?.text ?? '')
          : message.contentType === 101
            ? (message.encryptedPending && !message.textElem ? tr('e2ee.pendingText') : invitationSummary(message.textElem?.content ?? '', tr) ?? signalSummary(message.textElem?.content ?? '', tr))
            : message.contentType === 108
              ? tr('preview.card', { name: message.cardElem?.nickname || message.cardElem?.userID || '' })
              : message.contentType === 109
                ? tr('preview.location', { name: message.locationElem?.description || '' })
                : [102, 103, 104, 105].includes(message.contentType)
                  ? ''
                  : message.encryptedUnavailable ? tr('e2ee.waitingMessage') : tr('preview.unsupported'),
    // An unsent message sorts after the history but shows when it was written.
    createdAt: new Date((message.encryptedPending ? message.createTime : undefined) || message.sendTime || message.createTime || Date.now()),
    user: {
      _id: message.sendID || 'unknown',
      name: message.senderNickname || message.sendID,
      avatar: message.senderFaceUrl,
    },
    image: uploadingPhoto?.uri || message.pictureElem?.sourcePicture?.url || message.pictureElem?.sourcePath,
    imagePlaceholder: message.pictureElem?.snapshotPicture?.url,
    audio: message.soundElem?.sourceUrl || message.soundElem?.soundPath,
    video: message.videoElem?.videoUrl || message.videoElem?.videoPath,
    duration: message.soundElem?.duration ?? message.videoElem?.duration,
    file: message.fileElem && !uploadingPhoto
      ? {
        uri: message.fileElem.sourceUrl || message.fileElem.filePath || '',
        name: message.fileElem.fileName || tr('file.defaultName'),
        size: message.fileElem.fileSize,
      }
      : undefined,
    isFailed: message.status === 3,
    transfer:
      message.status === 1 && [102, 103, 104, 105].includes(message.contentType)
        ? {
          type: 'upload',
          progress:
              message.uploadProgress === undefined ? undefined : message.uploadProgress / 100,
        }
        : undefined,
    pending: message.status === 1,
    sent: message.status === 2,
    received: message.status === 2 && !!message.isRead,
  }, message.projection)
}
/** `held`: the conversation's newest message the SDK never had (`heldMessages`), shown when newer. */
export function toChat (conversation: Conversation, tr: Translate, userID?: string, held?: IMMessage): ChatListItem & { avatarID: string } {
  let lastMessage: IMessage | undefined
  try {
    const latest = conversation.latestMsg ? JSON.parse(conversation.latestMsg) as IMMessage : undefined
    const shown = held && (!latest || held.sendTime > latest.sendTime) ? held : latest
    if (shown)
      lastMessage = toMessage(shown, tr, userID)
  } catch {
    /* An invalid preview must not hide the conversation. */
  }
  // A cached encrypted chat: no preview until its message is read, but its time, so the list
  // does not show it at the bottom and move it up a moment later.
  if (!lastMessage && conversation.snapshotTime)
    lastMessage = { _id: `${conversation.conversationID}:snapshot`, text: '', system: true, createdAt: new Date(conversation.snapshotTime), user: { _id: '' } }
  return {
    id: conversation.conversationID,
    avatarID: conversation.groupID || conversation.userID || conversation.conversationID,
    title: isSavedConversation(conversation, userID) ? tr('saved.title') : conversation.showName || conversation.userID || conversation.groupID || 'Chat',
    kind: conversation.groupID ? 'group' : 'private',
    avatar: conversation.faceURL,
    unreadCount: conversation.unreadCount,
    draft: conversation.draftText,
    isPinned: conversation.isPinned,
    isMuted: conversation.recvMsgOpt === 2,
    isArchived: userID ? isConversationArchived(conversation.ex, userID) : undefined,
    lastMessage,
  }
}

export function routeMessages (messages: IMMessage[], conversations: Conversation[], self: string) {
  const byConversation: Record<string, IMMessage[]> = {}
  const remaining: IMMessage[] = []
  for (const message of messages) {
    const conversation = conversations.find(item => belongsToConversation(message, item, self))
    if (!conversation) {
      remaining.push(message)
      continue
    }
    const id = conversation.conversationID
    byConversation[id] = [...(byConversation[id] || []), message]
  }
  return { byConversation, remaining }
}
