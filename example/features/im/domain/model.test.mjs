import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeMessages, belongsToConversation, toMessage, toChat, messageSummary, unreadTotal } from './model.ts'
import { isConversationArchived, updateConversationArchiveEx } from './conversation-archive.ts'
import { zhT } from '../i18n/test-modules.mjs'

test('history and live events merge by client ID and preserve chronological display', () => {
  const first = { clientMsgID: 'a', sendTime: 1, status: 1 }
  const latest = { clientMsgID: 'b', sendTime: 2, status: 2 }
  const result = mergeMessages([first, latest], [{ ...first, status: 2 }])
  assert.deepEqual(result.map(m => m.clientMsgID), ['b', 'a'])
  assert.equal(result[1].status, 2)
})
test('messages stored in one server batch share a send time and keep their sequence order', () => {
  const earlier = { clientMsgID: 'z', sendTime: 5, seq: 9, status: 2 }
  const later = { clientMsgID: 'a', sendTime: 5, seq: 10, status: 2 }
  const pending = { clientMsgID: 'm', sendTime: 5, status: 3 }
  assert.deepEqual(mergeMessages([earlier], [later]).map(m => m.clientMsgID), ['a', 'z'])
  assert.deepEqual(mergeMessages([later], [earlier]).map(m => m.clientMsgID), ['a', 'z'])
  assert.deepEqual(mergeMessages([earlier, later], [pending]).map(m => m.clientMsgID), ['m', 'a', 'z'])
})
test('incoming direct messages cannot leak into a different chat', () => {
  assert.equal(belongsToConversation({ sendID: 'bob', recvID: 'me' }, { userID: 'bob' }, 'me'), true)
  assert.equal(belongsToConversation({ sendID: 'bob', recvID: 'me' }, { userID: 'alice' }, 'me'), false)
  assert.equal(belongsToConversation({ groupID: 'g' }, { groupID: 'other' }, 'me'), false)
})
test('failed messages never display a successful delivery receipt', () => {
  const message = toMessage({ clientMsgID: 'a', sendID: 'me', sendTime: 10, status: 3, contentType: 101, textElem: { content: 'hello' } }, zhT)
  assert.equal(message.sent, false)
  assert.equal(message.pending, false)
  assert.equal(message.text, 'hello')
})

test('message arriving before conversation metadata stays queued and is delivered once after metadata arrives', async () => {
  const { routeMessages } = await import('./model.ts')
  const message = { clientMsgID: 'first', sendID: 'bob', recvID: 'me', sendTime: 10 }
  const pending = routeMessages([message], [], 'me')
  assert.equal(pending.remaining.length, 1)
  const delivered = routeMessages(pending.remaining, [{ conversationID: 'bob-chat', userID: 'bob' }], 'me')
  assert.equal(delivered.remaining.length, 0)
  assert.equal(delivered.byConversation['bob-chat'][0].clientMsgID, 'first')
})

test('persisted media maps to official photo, voice, video and file bubbles', () => {
  const base = { clientMsgID: 'media', sendTime: 10, status: 2 }
  assert.equal(toMessage({ ...base, contentType: 102, pictureElem: { sourcePicture: { url: 'https://media/photo' } } }, zhT).image, 'https://media/photo')
  assert.equal(toMessage({ ...base, contentType: 103, soundElem: { sourceUrl: 'https://media/voice', duration: 4 } }, zhT).duration, 4)
  assert.equal(toMessage({ ...base, contentType: 104, videoElem: { videoUrl: 'https://media/video' } }, zhT).video, 'https://media/video')
  assert.deepEqual(toMessage({ ...base, contentType: 105, fileElem: { sourceUrl: 'https://media/file', fileName: 'a.pdf', fileSize: 123 } }, zhT).file, { uri: 'https://media/file', name: 'a.pdf', size: 123 })
})
test('failed media retains local preview and advertises failure; progress uses official transfer ring', () => {
  const message = { clientMsgID: 'media', sendTime: 10, contentType: 103, status: 3, soundElem: { soundPath: 'file:///voice', duration: 2 }, uploadProgress: 50 }
  assert.equal(toMessage(message, zhT).audio, 'file:///voice')
  assert.equal(toMessage(message, zhT).isFailed, true)
  assert.equal(toMessage(message, zhT).transfer, undefined)
  assert.deepEqual(toMessage({ ...message, status: 1 }, zhT).transfer, { type: 'upload', progress: 0.5 })
})

test('an encrypted chat photo not yet uploaded shows as the photo on this device, not as a file', () => {
  const photo = { clientMsgID: 'p', createTime: 10, contentType: 105, status: 3, encryptedText: true, fileElem: { fileName: '43.png' },
    protectedUpload: { type: 'image', uri: 'file:///43.png', name: '43.png', width: 300, height: 400 } }
  const shown = toMessage(photo, zhT)
  assert.equal(shown.image, 'file:///43.png')
  assert.equal(shown.file, undefined)
  assert.equal(shown.imageHeight, 400)
  assert.equal(shown.isFailed, true)
  const file = { ...photo, protectedUpload: { type: 'file', uri: 'file:///a.pdf', name: 'a.pdf' }, fileElem: { fileName: 'a.pdf' } }
  assert.equal(toMessage(file, zhT).file.name, 'a.pdf')
})
test('quote replies retain original author and bubble reference', () => {
  const original = { clientMsgID: 'original', sendID: 'bob', senderNickname: 'Bob', sendTime: 1, status: 2, contentType: 101, textElem: { content: 'hello' } }
  const result = toMessage({ ...original, clientMsgID: 'reply', contentType: 114, quoteElem: { text: 'answer', quoteMessage: original } }, zhT)
  assert.equal(result.text, 'answer')
  assert.equal(result.replyMessage._id, 'original')
  assert.equal(result.replyMessage.user.name, 'Bob')
})
test('revoked media becomes a system notice without the original attachment', () => {
  const result = toMessage({ clientMsgID: 'revoked', groupID: 'g1', sendTime: 1, status: 2, contentType: 2101, notificationElem: { detail: JSON.stringify({ revokerNickname: 'Bob' }) }, pictureElem: { sourcePicture: { url: 'https://private' } } }, zhT)
  assert.equal(result.system, true)
  assert.equal(result.text, 'Bob 撤回了一条消息')
  assert.equal(result.image, undefined)
})
test('an own recall reads 你撤回了 in the chat and the list, even when the SDK record names the revoker', () => {
  const revoked = { clientMsgID: 'own', sendID: 'me', sendTime: 1, status: 2, contentType: 2101, notificationElem: { detail: JSON.stringify({ revokerID: 'me', revokerNickname: 'Me' }) } }
  assert.equal(toMessage(revoked, zhT, 'me').text, '你撤回了一条消息')
  assert.equal(toChat({ conversationID: 'c', userID: 'bob', unreadCount: 0, latestMsg: JSON.stringify(revoked) }, zhT, 'me').lastMessage.text, '你撤回了一条消息')
})
test('a recall by someone else names them in a group, and in a one-to-one chat is 对方撤回了', () => {
  const revoked = { clientMsgID: 'r', sendID: 'bob', senderNickname: 'Bob', sendTime: 1, status: 2, contentType: 2101, notificationElem: { detail: JSON.stringify({ revokerID: 'bob', revokerNickname: 'Bob' }) } }
  assert.equal(toMessage(revoked, zhT, 'me').text, '对方撤回了一条消息')
  assert.equal(toMessage({ ...revoked, groupID: 'g1' }, zhT, 'me').text, 'Bob 撤回了一条消息')
  // An earlier version's encrypted recall recorded no name: the sender's stands in.
  const unnamed = { ...revoked, notificationElem: { detail: JSON.stringify({ revokedBySelf: false }) } }
  assert.equal(toMessage(unnamed, zhT, 'me').text, '对方撤回了一条消息')
  assert.equal(toMessage({ ...unnamed, groupID: 'g1' }, zhT, 'me').text, 'Bob 撤回了一条消息')
})
test('group notifications display readable event names', () => {
  assert.equal(toMessage({ clientMsgID: 'group', sendTime: 1, status: 2, contentType: 1501 }, zhT).text, '群聊已创建')
})

test('archive metadata is namespaced per user and preserves JSON ex fields', () => {
  const ex = updateConversationArchiveEx('{"other":"preserve"}', 'alice', true)
  assert.equal(isConversationArchived(ex, 'alice'), true)
  assert.equal(isConversationArchived(ex, 'bob'), false)
  assert.equal(JSON.parse(ex).other, 'preserve')
  assert.equal(isConversationArchived(updateConversationArchiveEx(ex, 'alice', false), 'alice'), false)
})

test('legacy non-JSON ex is wrapped intact before archive metadata is added', () => {
  const ex = updateConversationArchiveEx('legacy-opaque-data', 'alice', true)
  assert.equal(JSON.parse(ex).$legacyConversationEx, 'legacy-opaque-data')
  assert.equal(isConversationArchived(ex, 'alice'), true)
})

test('chat list projection scopes archived state to the current user', () => {
  const ex = updateConversationArchiveEx('', 'alice', true)
  const conversation = { conversationID: 'c', userID: 'bob', showName: 'Bob', unreadCount: 0, ex }
  assert.equal(toChat(conversation, zhT, 'alice').isArchived, true)
  assert.equal(toChat(conversation, zhT, 'bob').isArchived, false)
})

test('chat list items preserve conversation ids separately from group and private avatar ids', () => {
  const group = toChat({ conversationID: 'group-conversation', groupID: 'group-1', showName: 'QA 群', unreadCount: 0 }, zhT)
  assert.equal(group.id, 'group-conversation')
  assert.equal(group.avatarID, 'group-1')
  assert.equal(group.kind, 'group')

  const direct = toChat({ conversationID: 'private-conversation', userID: 'peer-1', showName: 'Peer', unreadCount: 0 }, zhT)
  assert.equal(direct.id, 'private-conversation')
  assert.equal(direct.avatarID, 'peer-1')
  assert.equal(direct.kind, 'private')
})

test('real card and location messages provide previews and native quote targets', () => {
  const base = { clientMsgID: 'rich', sendTime: 10, status: 2 }
  const card = { ...base, contentType: 108, cardElem: { userID: 'alice', nickname: 'Alice' } }
  assert.equal(toMessage(card, zhT).text, '[名片] Alice')
  assert.equal(toMessage({ ...base, contentType: 109, locationElem: { latitude: 31, longitude: 121, description: '上海' } }, zhT).text, '[位置] 上海')
  assert.equal(toMessage({ ...base, contentType: 114, quoteElem: { text: 'thanks', quoteMessage: card } }, zhT).replyMessage.text, '[名片] Alice')
})
test('quoted non-text messages retain playable payload plus their original quote', () => {
  const source = { clientMsgID: 'source', contentType: 102, sendTime: 5, status: 2, pictureElem: { sourcePicture: { url: 'https://example.org/photo' } } }
  const mapped = toMessage({ clientMsgID: 'response', contentType: 103, sendTime: 10, status: 2, soundElem: { sourceUrl: 'https://example.org/audio', duration: 3 }, ex: JSON.stringify({ imRichReplyV1: source }) }, zhT)
  assert.equal(mapped.audio, 'https://example.org/audio')
  assert.equal(mapped.replyMessage.image, 'https://example.org/photo')
  assert.equal(mapped.replyMessage._id, 'source')
})

test('a restored pending message shows its own text, and the placeholder only without a body', () => {
  const pending = { clientMsgID: 'p', sendID: 'me', sendTime: 10, status: 3, contentType: 101, encryptedPending: true, encryptedText: true }
  assert.equal(toMessage({ ...pending, textElem: { content: 'written offline' } }, zhT).text, 'written offline')
  assert.equal(toMessage(pending, zhT).text, zhT('e2ee.pendingText'))
})

test('a cached chat without its preview keeps its place by time, with no sender prefix, its preview pending', () => {
  const chat = toChat({ conversationID: 'sg_a', groupID: 'a', conversationType: 3, showName: 'G', unreadCount: 0, snapshotTime: 1764000000000 }, zhT)
  assert.equal(new Date(chat.lastMessage.createdAt).getTime(), 1764000000000)
  assert.equal(chat.lastMessage.text, '')
  assert.equal(chat.lastMessage.system, true)
  assert.equal(chat.previewPending, true)
  const live = toChat({ conversationID: 'sg_a', groupID: 'a', conversationType: 3, showName: 'G', unreadCount: 0 }, zhT)
  assert.equal(live.lastMessage, undefined)
  assert.equal(live.previewPending, undefined)
})

test('a message read again keeps its attachment descriptor while it names the same file', () => {
  const media = { url: 'https://files.test/a', key: 'k', noncePrefix: 'n', name: 'a.jpg', mime: 'image/jpeg', size: 1, width: 1, height: 1, duration: 0, kind: 'image' }
  const first = { clientMsgID: 'm', sendTime: 1, status: 2, contentType: 102, encryptedAttachment: media }
  const [same] = mergeMessages([first], [{ ...first, seq: 5, encryptedAttachment: { ...media } }])
  assert.equal(same.encryptedAttachment, media)
  assert.equal(same.seq, 5)
  const [other] = mergeMessages([first], [{ ...first, encryptedAttachment: { ...media, url: 'https://files.test/b' } }])
  assert.notEqual(other.encryptedAttachment, media)
  assert.equal(other.encryptedAttachment.url, 'https://files.test/b')
})

test('an encrypted photo quoted in a reply reads [图片], not as the file it travels as', () => {
  const media = { kind: 'image', url: 'https://cdn/x', key: 'k', noncePrefix: 'n', name: 'photo.png', size: 2048, mime: 'image/png' }
  const photo = { clientMsgID: 'p', sendID: 'bob', senderNickname: 'Bob', sendTime: 9, status: 2, contentType: 105, encryptedText: true, fileElem: { fileName: 'photo.png', fileSize: 2048 }, encryptedAttachment: media }
  const reply = { clientMsgID: 'r', sendID: 'me', sendTime: 10, status: 2, contentType: 101, textElem: { content: 'nice' }, ex: JSON.stringify({ imRichReplyV1: photo }) }
  const shown = toMessage(reply, zhT)
  assert.equal(shown.replyMessage.attachmentKind, 'image')
  assert.equal(messageSummary(shown.replyMessage, zhT), '[图片]')
  assert.equal(shown.replyMessage.user.name, 'Bob')
  // Known only from the reply (the reader has not loaded it): the same.
  const known = { clientMsgID: 'p', sendID: 'bob', senderNickname: 'Bob', sendTime: 9, status: 2, contentType: 105, encryptedText: true, fileElem: { fileName: 'clip.mp4' }, quotedAttachmentKind: 'video' }
  assert.equal(messageSummary(toMessage({ ...reply, ex: JSON.stringify({ imRichReplyV1: known }) }, zhT).replyMessage, zhT), '[视频]')
  // A file is still named; a message with words reads as them.
  assert.equal(messageSummary(toMessage({ ...photo, encryptedAttachment: { ...media, kind: 'file', name: 'a.pdf' }, fileElem: { fileName: 'a.pdf' } }, zhT), zhT), '[文件] a.pdf')
  assert.equal(messageSummary(toMessage(reply, zhT), zhT), 'nice')
})

test('an encrypted message read again and not opened keeps what was opened, and takes the rest', () => {
  const sealed = { clientMsgID: 'a', sendTime: 1, status: 2, contentType: 110, customElem: { data: 'cipher' } }
  const opened = { ...sealed, contentType: 101, encryptedText: true, textElem: { content: 'hello' } }
  const [kept] = mergeMessages([opened], [{ ...sealed, encryptedUnavailable: true, isRead: true }])
  assert.equal(kept.contentType, 101)
  assert.equal(kept.textElem.content, 'hello')
  assert.equal(kept.encryptedUnavailable, undefined)
  assert.equal(kept.isRead, true)
  // Another body under the same ID (not the message opened) is not kept over.
  const [other] = mergeMessages([opened], [{ ...sealed, customElem: { data: 'other' }, encryptedUnavailable: true }])
  assert.equal(other.encryptedUnavailable, true)
  assert.equal(other.contentType, 110)
})

test('a muted chat keeps its unread out of the tab total', () => {
  assert.equal(unreadTotal([{ unreadCount: 2, recvMsgOpt: 2 }, { unreadCount: 3, recvMsgOpt: 0 }, { unreadCount: 1 }]), 4)
  assert.equal(unreadTotal([{ unreadCount: 5, recvMsgOpt: 2 }]), 0)
})

test('a failed message the peer refused says why in place of 发送失败; other failures and sent messages do not', () => {
  const base = { clientMsgID: 'a', sendID: 'me', sendTime: 10, contentType: 101, textElem: { content: 'hello' } }
  assert.equal(toMessage({ ...base, status: 3, sendRefused: 1303 }, zhT).failedReason, '你们还不是好友，请先添加对方为好友')
  assert.equal(toMessage({ ...base, status: 3, sendRefused: 1302 }, zhT).failedReason, '消息已发出，但被对方拒收了')
  assert.equal(toMessage({ ...base, status: 3 }, zhT).failedReason, undefined)
  assert.equal(toMessage({ ...base, status: 2, sendRefused: 1303 }, zhT).failedReason, undefined)
})
