import { AppState } from 'react-native'
import SDK, { LoginStatus, OpenIMEmitter } from '@openim/rn-client-sdk'
import { Directory, Paths } from 'expo-file-system'
import type { IMClient, ServerConfig, Session } from '../../domain/types'
import { requireUnprotectedMessage } from '../../e2ee/protected-message.ts'
import { ProductError } from '../../shared/product-error'
import type { E2EETransport } from '../e2ee/api-transport'
import { attachmentFileName, voiceMimeType } from '../e2ee/attachment-name'
import { createProductOwner } from '../e2ee/group-keys/owner'
import { createNativeProductSession } from '../e2ee/native-session'
import { clearEncryptedMediaCache, initializeEncryptedMediaCache } from '../e2ee/temporary-media.native'
import { createWebMessageEvents } from '../e2ee/web/message-events'
import { createNativeMedia } from './media'
import { timeSDKCalls } from './sdk-timing'

timeSDKCalls(SDK)

let sessionLifecycle = Promise.resolve()
function withSessionLifecycle (operation: () => Promise<void>): Promise<void> {
  const pending = sessionLifecycle.then(operation, operation)
  sessionLifecycle = pending.then(() => {}, () => {})
  return pending
}

let initialized = false
let encryptionSession: { session: Session, config: ServerConfig } | undefined
// The account's key session; login acquires it and settings share its lifetime.
const encryption = createProductOwner(auth => {
  const owner = createNativeProductSession(auth)
  return { ...owner, events: createWebMessageEvents(owner.chat, auth.current) }
})
let protectedDraftUser: string | undefined
let protectedDraftServer: string | undefined
/** Messages per page of history (`history`). */
const HISTORY_PAGE = 50
const protectedDrafts = new Map<string, string>()
const protectedMentionDrafts = new Map<string, string[]>()

export function isProtectedDraft (conversationID: string) {
  return /^(si_|sg_)/.test(conversationID)
}

export function readProtectedDraft (userID: string, conversationID: string) {
  return userID === protectedDraftUser ? protectedDrafts.get(conversationID) ?? '' : ''
}

export function writeProtectedDraft (userID: string, conversationID: string, text: string) {
  if (userID !== protectedDraftUser)
    return
  if (text)
    protectedDrafts.set(conversationID, text)
  else
    protectedDrafts.delete(conversationID)
}

export function readProtectedMentions (userID: string, conversationID: string) {
  return userID === protectedDraftUser ? [...(protectedMentionDrafts.get(conversationID) ?? [])] : []
}

export function writeProtectedMentions (userID: string, conversationID: string, ids: string[]) {
  if (userID !== protectedDraftUser)
    return
  if (ids.length)
    protectedMentionDrafts.set(conversationID, [...new Set(ids)])
  else
    protectedMentionDrafts.delete(conversationID)
}

function resetProtectedDrafts (session: Session, config: ServerConfig) {
  if (protectedDraftUser !== session.userID || protectedDraftServer !== config.chat) {
    protectedDrafts.clear()
    protectedMentionDrafts.clear()
  }
  protectedDraftUser = session.userID
  protectedDraftServer = config.chat
}

// The signed-in account's session; one being added (waiting for approval) is not it.
const inUse = () => encryptionSession && encryption.current(encryptionSession.session.userID)

export function getEncryptionSession (auth: E2EETransport) {
  return encryption.acquire(auth)
}

export function protectedSession () {
  const owner = inUse()
  if (!owner)
    throw new ProductError('e2ee.deviceSetupRequired')
  return owner
}

/**
 * How long, in seconds, the server keeps a push token (`updateFcmToken`'s expireTime). It is sent
 * again on every connection, so only a device that stopped opening the app runs out.
 */
const PUSH_TOKEN_LIFETIME = 30 * 24 * 60 * 60

export const client: IMClient = {
  login(session, config) {
    return withSessionLifecycle(async () => {
      const scope = { session, config }
      encryptionSession = scope
      initializeEncryptedMediaCache()
      resetProtectedDrafts(session, config)
      await encryption.acquire({ session, baseURL: config.chat, current: () => encryptionSession === scope })
      // A JS reload (Metro, an update) leaves the native SDK signed in from the previous JS context,
      // and it refuses to sign in again; that error read as "offline" until the app was killed. The
      // same account still signed in is a login that has already happened.
      const status = await SDK.getLoginStatus().catch(() => undefined)
      if (status === LoginStatus.Logged && (await SDK.getLoginUserID().catch(() => '')) === session.userID) {
        initialized = true
        return
      }
      if (!initialized) {
        const directory = new Directory(Paths.document, 'openim')
        directory.create({ intermediates: true, idempotent: true })
        await SDK.initSDK({
          apiAddr: config.api,
          wsAddr: config.ws,
          dataDir: directory.uri.replace('file://', ''),
          logFilePath: directory.uri.replace('file://', ''),
          logLevel: 1,
          isLogStandardOutput: false,
        })
        initialized = true
      }
      await SDK.login({ userID: session.userID, token: session.imToken })
    })
  },
  async synchronizeProtectedGroups() {
    await inUse()?.actions.synchronizeGroups()
  },
  async encryptionDeviceRevoked() {
    return await inUse()?.actions.deviceRevoked() ?? false
  },
  async prepareLogout() {
    await inUse()?.prepareLogout()
  },
  logout() {
    return withSessionLifecycle(async () => {
      encryptionSession = undefined
      protectedDraftUser = undefined
      protectedDraftServer = undefined
      protectedDrafts.clear()
      protectedMentionDrafts.clear()
      try {
        await encryption.close()
        clearEncryptedMediaCache()
      } finally {
        try {
          await SDK.logout()
        } finally {
          initialized = false
          await SDK.unInitSDK()
        }
      }
    })
  },
  networkChanged: () => SDK.networkStatusChanged(),
  on(event, handler) {
    // Only the Web SDK emits group read receipts. iOS rejects listeners for events missing
    // from the native module's supportedEvents (a red screen in debug), and Android never
    // fires this one, so native gets its group read counts from the business notification.
    if (event === 'onRecvGroupReadReceipt')
      return () => {}
    const listener = OpenIMEmitter.addListener(
      event === 'onProgress' ? 'SendMessageProgress' : event,
      (data: unknown) => {
        // Without an open key session, protected rows are never shown raw.
        const owner = inUse()
        if (owner)
          owner.events.deliver(event, data, handler)
        else
          handler(data)
      }
    )
    return () => listener.remove()
  },
  async conversations (offset) {
    const owner = inUse()
    const rows = await SDK.getConversationListSplit({ offset, count: 100 })
    return owner ? owner.events.conversations(rows) : rows
  },
  async conversation (sourceID, sessionType = 1) {
    const owner = inUse()
    const row = await SDK.getOneConversation({ sourceID, sessionType })
    return owner ? owner.events.conversation(row) : row
  },
  async history (conversationID, startClientMsgID) {
    const owner = inUse()
    // 50 a page: measured on the Xiaomi (2026-12-10), 30 dropped half again as many frames while
    // history loaded (more pages, each inserted mid-flick), 100 left the list blank in places (one
    // insert held JS for 0.6s); 50 was as smooth as 100 and as free of blanks as 30.
    const result = await SDK.getAdvancedHistoryMessageList({ conversationID, startClientMsgID, count: HISTORY_PAGE, viewType: 0 })
    if (!owner)
      return result
    const messageList = await owner.events.messages(result.messageList ?? [], conversationID)
    if (owner !== inUse())
      throw new ProductError('session.changedResend')
    const oldest = [...(result.messageList ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0) || a.sendTime - b.sendTime)[0]
    return { ...result, messageList, cursor: oldest?.clientMsgID }
  },
  async reopenProtected (messages, conversationID) {
    const owner = inUse()
    if (!owner)
      return messages
    const opened = await owner.events.messages(messages, conversationID)
    if (owner !== inUse())
      throw new ProductError('session.changedResend')
    return opened
  },
  createMedia: media => createNativeMedia(media),
  async createLocation(location) {
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return { ...message, contentType: 109, locationElem: location, encryptedText: true }
  },
  async createCard(card) {
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return { ...message, contentType: 108, cardElem: card, encryptedText: true }
  },
  async createProtectedStructuredForward(original) {
    if (![106, 108, 109].includes(original.contentType))
      throw new ProductError('e2ee.messageUnsupported')
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return { ...message, contentType: original.contentType, cardElem: original.cardElem, locationElem: original.locationElem, atTextElem: original.atTextElem, encryptedForward: true, encryptedText: true }
  },
  async createProtectedMention(text, members) {
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return { ...message, contentType: 106, encryptedText: true, atTextElem: { text, atUserList: members.map(member => member.userID), atUsersInfo: members.map(member => ({ atUserID: member.userID, groupNickname: member.nickname || member.userID })) } }
  },
  createText: text => SDK.createTextMessage(text),
  createQuote: (text, message) => {
    requireUnprotectedMessage(message)
    return SDK.createQuoteMessage({ text, message: message as Parameters<typeof SDK.createForwardMessage>[0] })
  },
  createForward: message => {
    requireUnprotectedMessage(message)
    return SDK.createForwardMessage(message as Parameters<typeof SDK.createForwardMessage>[0])
  },
  // Says only which message: an encrypted message's revocation exposes nothing of what it said.
  revoke: (conversationID, clientMsgID) => SDK.revokeMessage({ conversationID, clientMsgID }),
  async search(conversationID, keyword, pageIndex) {
    // Only ciphertext is stored for protected conversations; there is nothing to search.
    if (isProtectedDraft(conversationID))
      return { messages: [], total: 0 }
    const result = await SDK.searchLocalMessages({ conversationID, keywordList: [keyword], pageIndex, count: 30 })
    return { messages: result.searchResultItems?.flatMap(item => item.messageList) || [], total: result.totalCount }
  },
  async createProtectedMediaForward (media) {
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return {
      ...message, contentType: 105, encryptedAttachment: media, encryptedForward: true, encryptedText: true,
      fileElem: { fileName: media.name, fileSize: media.size },
    }
  },
  async createProtectedMedia (media) {
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return {
      ...message, contentType: 105, protectedUpload: media, encryptedText: true,
      // Named as it will be sent, so the bubble does not change name once it is.
      fileElem: { fileName: media.name && attachmentFileName(media.type, media.name, media.mimeType || (media.type === 'audio' ? voiceMimeType(media.uri) : '')) },
    }
  },
  openProtectedFile: async (media, role, purpose) => protectedSession().openFile(media, role, purpose),
  sealProtectedEdit: (conversation, target, text) => protectedSession().chat.sealEdit(conversation, target, text),
  openProtectedEdit: (conversationID, source, sealed, at) => protectedSession().chat.openEdit(conversationID, source, sealed, at),
  async createProtectedText (text, quote, forward) {
    const message = await SDK.createCustomMessage({ data: '{}', extension: '', description: '' })
    return quote
      ? { ...message, contentType: 114, encryptedText: true, quoteElem: { text, quoteMessage: quote } }
      : { ...message, contentType: 101, encryptedText: true, textElem: { content: text }, encryptedForward: forward ? true : undefined }
  },
  protectsLocalOutbox: conversation => [1, 2, 3].includes(conversation.conversationType),
  synchronizeProtectedConversation: (conversation, membershipChanged) => inUse()?.chat.synchronize(conversation, membershipChanged) ?? Promise.resolve(),
  protectedPendingMessages: conversation => inUse()?.chat.pendingMessages(conversation) ?? Promise.resolve([]),
  stageProtectedMessage: (message, conversation) => protectedSession().chat.stage(message, conversation),
  cancelSend: clientMsgID => inUse()?.chat.cancel(clientMsgID),
  async send (message, conversation) {
    if ([1, 2, 3].includes(conversation.conversationType)) {
      const chat = protectedSession().chat
      return message.encryptedPending ? chat.retryPending(message, conversation) : chat.send(message, conversation)
    }
    requireUnprotectedMessage(message)
    return SDK.sendMessage({
      message: message as Parameters<typeof SDK.sendMessage>[0]['message'],
      recvID: conversation.userID || '',
      groupID: conversation.groupID || '',
    })
  },
  read: conversationID => SDK.markConversationMessageAsRead(conversationID),
  reconnected() {
    void inUse()?.chat.reconnected().catch(() => {})
  },
  registerPushToken: token => SDK.updateFcmToken(token, PUSH_TOKEN_LIFETIME),
  setBackground: background => SDK.setAppBackgroundStatus(background),
  setBadge: count => SDK.setAppBadge(count),
  async catchUp() {
    // Saying the app is in the foreground makes the SDK pull missed messages. Only when it is: the
    // server stops offline pushes to a foreground app.
    if (AppState.currentState === 'active')
      await SDK.setAppBackgroundStatus(false)
  },
}

export async function getSDKClient () {
  return SDK
}


export function prepareEncryptedGroupAdmission () {
  const owner = protectedSession()
  // New members get copies of every key version; who they are comes from the server's member list.
  return async (groupID: string) => {
    if (inUse() !== owner)
      throw new ProductError('session.changedResend')
    await owner.chat.admitMembers(groupID)
  }
}
