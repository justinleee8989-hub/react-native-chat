import { callNotice, type CallNotice } from '../calls/call-notice.ts'
import { MENTION_ALL_ID } from '../domain/mention'
import { mergeMessages } from '../domain/model'
import type { Conversation, IMClient, IMMessage } from '../domain/types'
import { revokedEncryptedMessage } from '../e2ee/message-projection.ts'
import type { MessageKey } from '../i18n/translate.ts'
import { diagnostic } from '../shared/diagnostics'
import { isProductError, ProductError } from '../shared/product-error.ts'
import { createConnectCatchUp, createSyncRetry } from './connect-catch-up'
import { offlineStatus } from './connection-status'
import { e2eeDevicesChanged, e2eeGroupKeyConversation, e2eeRosterConversation } from './e2ee-commit-notice'
import { createAccountEncryptionSync, createEncryptionSync, createGroupInventorySync } from './encryption-sync'
import { groupReadNotice } from './group-read-notice'
import { announceMessages } from './in-app-notice'
import type { Messaging } from './messaging'
import type { Runtime } from './runtime'
import { createUnavailableRetry } from './unavailable-retry'

/** Whether the list shows this chat's latest message as one that could not be opened (not a failed check). */
function previewUnavailable (conversation: Conversation) {
  if (!conversation.latestMsg?.includes('"encryptedUnavailable":true'))
    return false
  try {
    return (JSON.parse(conversation.latestMsg) as IMMessage).encryptedUnavailable === true
  } catch {
    return false
  }
}

export interface EventHandlers {
  /** The sign-in these events belong to (`runtime.generation`): later ones are dropped. */
  epoch: number
  /** Signs out; a kicked or expired session keeps its encryption device (store.ts logout). */
  logout: (reason?: MessageKey) => Promise<unknown>
  /** A new one-to-one message, for the call it may record the end of. */
  receiveCall?: (message: IMMessage) => void
  /** The IM connection is back: anything said while it was down may not arrive as a message. */
  connected?: () => void
  /** The chat server's word that a call changed: asked about at once rather than at the next check. */
  callChanged?: (notice: CallNotice) => void
}
export function subscribeEvents (
  client: IMClient,
  runtime: Runtime,
  messaging: Messaging,
  { epoch, logout, receiveCall = () => {}, connected = () => {}, callChanged = () => {} }: EventHandlers
) {
  const disposers: (() => void)[] = []
  const on = (event: string, handler: (data: unknown) => void) => {
    disposers.push(
      client.on(event, data => {
        if (epoch === runtime.generation)
          handler(data)
      })
    )
  }
  const encryptionSync = createEncryptionSync(client, () => epoch === runtime.generation,
    id => runtime.state.conversations.find(item => item.conversationID === id))
  // Chats opened again after a reconnect come in a burst: one refresh brings all their previews.
  let previews: ReturnType<typeof setTimeout> | undefined
  const refreshPreviews = () => {
    if (!previews)
      previews = setTimeout(() => {
        previews = undefined
        void messaging.refresh().catch(() => {})
      }, 500)
  }
  const reopening = createUnavailableRetry(client, runtime, () => epoch === runtime.generation, refreshPreviews)
  disposers.push(reopening.dispose, () => clearTimeout(previews))
  // A list preview that could not be opened is opened again once keys were fetched. A new device's
  // first sync decrypts the list while its chats' keys are still being fetched (synchronizeGroups),
  // and those messages never came as messages, so nothing tried them again: the list said
  // 这条消息暂时无法显示 until the chat was opened (2026-12-29).
  const reopenPreviews = () => {
    if (epoch === runtime.generation && runtime.state.conversations.some(previewUnavailable))
      refreshPreviews()
  }
  // A chat's key just fetched opens what could not be opened before it.
  const synchronizeEncryption = (id: string, membershipChanged: boolean) =>
    encryptionSync.synchronize(id, membershipChanged).then(() => {
      void reopening.now(id)
      reopenPreviews()
    })
  const reportEncryptionFailure = (error: unknown) => {
    if (epoch === runtime.generation)
      runtime.reportSyncError(error)
  }
  let conversations = runtime.state.conversations
  disposers.push(runtime.subscribe(() => {
    const next = runtime.state.conversations
    if (next === conversations)
      return
    conversations = next
    // Covers both SDK new-conversation events and a completed catalogue refresh.
    // Only previously deferred hints are resumed, not every ordinary list change.
    void encryptionSync.resume(reportEncryptionFailure).catch(reportEncryptionFailure)
  }))
  const synchronizeAccountDevices = createAccountEncryptionSync(synchronizeEncryption,
    () => runtime.state.conversations.filter(item => client.protectsLocalOutbox?.(item)).map(item => item.conversationID),
    () => epoch === runtime.generation, reportEncryptionFailure)
  const synchronizeLocalGroups = createGroupInventorySync(() => epoch === runtime.generation,
    () => (client.synchronizeProtectedGroups?.() ?? Promise.resolve()).then(reopenPreviews))
  for (const event of ['onGroupDismissed', 'onJoinedGroupDeleted'])
    on(event, () => {
      void synchronizeLocalGroups().catch(reportEncryptionFailure)
    })
  // Best effort: a failed pull leaves things as they were without it, so it says nothing.
  const catchUp = createConnectCatchUp(() => {
    if (epoch === runtime.generation)
      void client.catchUp?.().catch(() => {})
  })
  disposers.push(catchUp.cancel)
  const syncRetry = createSyncRetry(() => {
    if (epoch === runtime.generation)
      void client.catchUp?.().catch(() => {})
  })
  disposers.push(syncRetry.cancel)
  let deviceCheck: Promise<boolean> | undefined
  const checkDevice = () => {
    if (deviceCheck)
      return deviceCheck
    const check = async () => {
      const revoked = await client.encryptionDeviceRevoked?.()
      if (epoch !== runtime.generation)
        return false
      if (revoked) {
        await logout('e2ee.deviceRevoked')
        return false
      }
      return true
    }
    const pending = check().finally(() => {
      if (deviceCheck === pending)
        deviceCheck = undefined
    })
    deviceCheck = pending
    return pending
  }
  // A send found this device missing from the fresh directory. The server confirms before sign-out.
  if (client.onEncryptionDeviceRevoked)
    disposers.push(client.onEncryptionDeviceRevoked(() => {
      if (epoch === runtime.generation)
        void checkDevice().catch(reportEncryptionFailure)
    }))
  for (const event of ['onGroupMemberAdded', 'onGroupMemberDeleted', 'onJoinedGroupAdded', 'onGroupInfoChanged'])
    on(event, data => {
      const groupID = (data as { groupID?: unknown } | undefined)?.groupID
      if (typeof groupID === 'string' && groupID)
        void synchronizeEncryption(`sg_${groupID}`, true).catch(reportEncryptionFailure)
    })
  on('onProgress', data => {
    const event = data as { clientMsgID?: string, progress: number, message?: IMMessage }
    const messageID = event.clientMsgID || event.message?.clientMsgID
    for (const [id, messages] of Object.entries(runtime.state.messages)) {
      const message = messages.find(item => item.clientMsgID === messageID && item.status === 1)
      if (message)
        runtime.addMessages(id, [
          { ...message, uploadProgress: Math.max(0, Math.min(100, event.progress)) },
        ])
    }
  })
  // While the server is unreachable the SDK keeps retrying; each attempt would flip the bar between
  // 连接中 and the failure. It says the failure until a connection succeeds.
  on('onConnecting', () => {
    runtime.link = 'connecting'
    if (runtime.state.status !== offlineStatus)
      runtime.update({ status: 'connecting' })
  })
  on('onConnectSuccess', () => {
    runtime.link = 'connected'
    // Before the status change below releases messages that waited offline (`connectionWithin`).
    client.reconnected?.()
    // What failed while the connection was down is no longer so: the refresh the sync brings says
    // anything that still fails. A failure said only as 网络异常 goes too.
    const { error } = runtime.state
    runtime.update({
      status: 'connected',
      syncError: '',
      ...(isProductError(error) && error.key === 'status.offline' ? { error: '' } : {}),
    })
    connected()
    catchUp.connected()
    reopening.all()
    void checkDevice().then(async active => {
      if (active)
        try {
          await synchronizeLocalGroups()
        } catch (error) {
          reportEncryptionFailure(error)
        }

      if (active && epoch === runtime.generation && runtime.activeID)
        await synchronizeEncryption(runtime.activeID, true)
    }).catch(reportEncryptionFailure)
  })
  // A background failure from just before the connection was found lost is the same loss: the
  // header says 未连接, and the sync after reconnecting says anything that still fails.
  on('onConnectFailed', () => {
    catchUp.cancel()
    syncRetry.cancel()
    runtime.link = 'failed'
    runtime.update({ status: offlineStatus, syncError: '' })
  })
  on('onSyncServerStart', () => runtime.update({ status: 'syncing' }))
  on('onSyncServerFinish', () => {
    syncRetry.finished()
    runtime.update({ status: 'connected' })
    void synchronizeLocalGroups().catch(reportEncryptionFailure)
    const id = runtime.activeID
    void messaging
      .refresh()
      .then(() => {
        if (epoch === runtime.generation && id && id === runtime.activeID)
          return messaging.loadHistory(id).then(() => messaging.readActive(id))
      })
      .catch(error => {
        if (epoch === runtime.generation)
          runtime.reportSyncError(error)
      })
  })
  // The header said 同步中 from the start until the next sync finished, which a poor network
  // with every retry failing never brings: it says the sync failed, and the next start says 同步中.
  on('onSyncServerFailed', () => {
    if (runtime.state.status === 'syncing')
      runtime.update({ status: 'syncFailed' })
    runtime.reportSyncError(new ProductError('sync.failedRefresh'))
    syncRetry.failed()
  })
  // Said apart: a user signed out because the same account signed in elsewhere could not tell it
  // from an expired login or a network problem.
  on('onKickedOffline', () => {
    void logout('session.kicked')
  })
  for (const event of ['onUserTokenExpired', 'onUserTokenInvalid'])
    on(event, () => {
      void logout('session.expired')
    })
  for (const event of ['onConversationChanged', 'onNewConversation'])
    on(event, data => {
      runtime.mergeConversations(data as Conversation[])
      forgetReadMentions()
    })
  // A chat read (here or on another device) has no 有人@我 left.
  const forgetReadMentions = () => {
    const mentioned = runtime.state.mentioned
    if (!mentioned)
      return
    const read = Object.keys(mentioned).filter(id => !runtime.state.conversations.find(item => item.conversationID === id)?.unreadCount)
    if (!read.length)
      return
    const next = { ...mentioned }
    for (const id of read)
      delete next[id]
    runtime.update({ mentioned: next })
  }
  // A mention of this user or of everyone, in a chat not open now: 有人@我 until the chat is read.
  const noteMentions = (incoming: IMMessage[]) => {
    const self = runtime.state.session?.userID || ''
    let mentioned = runtime.state.mentioned
    for (const message of incoming) {
      // Only a group's messages mention anyone.
      if (message.contentType !== 106 || !message.groupID || message.sendID === self)
        continue
      const id = runtime.state.conversations.find(item => item.groupID === message.groupID)?.conversationID
      if (!id || id === runtime.activeID)
        continue
      const list = message.atTextElem?.atUserList ?? []
      const kind = list.includes(self) ? 'me' : list.includes(MENTION_ALL_ID) ? 'all' : undefined
      // Being named outranks 所有人.
      if (kind && mentioned?.[id] !== 'me' && mentioned?.[id] !== kind)
        mentioned = { ...mentioned, [id]: kind }
    }
    if (mentioned !== runtime.state.mentioned)
      runtime.update({ mentioned })
  }
  const receive = (data: unknown) => {
    const incoming = (Array.isArray(data) ? data : [data]) as IMMessage[]
    incoming.forEach(receiveCall)
    // SDK message callbacks can precede the new-conversation callback.
    noteMentions(incoming)
    runtime.pendingMessages = mergeMessages(runtime.pendingMessages, incoming)
    runtime.drainMessages()
    reopening.received(incoming)
    if (runtime.activeID)
      void client.read(runtime.activeID).catch(error => {
        if (epoch === runtime.generation)
          runtime.reportSyncError(error)
      })
    void messaging.refresh().catch(error => {
      if (epoch === runtime.generation)
        runtime.reportSyncError(error)
    })
  }
  on('onNewRecvMessageRevoked', data => {
    const info = data as { clientMsgID: string, revokerNickname?: string }
    for (const [id, messages] of Object.entries(runtime.state.messages)) {
      const source = messages.find(item => item.clientMsgID === info.clientMsgID)
      if (!source)
        continue
      // An encrypted message keeps nothing of what it said once revoked.
      const detail = JSON.stringify(info)
      runtime.addMessages(id, [source.encryptedText || source.encryptedUnavailable
        ? revokedEncryptedMessage(source, detail)
        : { ...source, contentType: 2101, notificationElem: { detail } }])
    }
    void messaging.refresh().catch(error => {
      if (epoch === runtime.generation)
        runtime.reportSyncError(error)
    })
  })
  on('onRecvC2CReadReceipt', data => {
    const receipts = Array.isArray(data) ? data as Array<{
      userID?: string
      groupID?: string
      msgIDList?: string[]
      sessionType?: number
    }> : []
    for (const receipt of receipts) {
      if (!receipt.userID || receipt.groupID || receipt.sessionType !== 1 || !Array.isArray(receipt.msgIDList))
        continue
      const conversation = runtime.state.conversations.find(item => !item.groupID && item.userID === receipt.userID)
      if (!conversation)
        continue
      const ids = new Set(receipt.msgIDList)
      const messages = (runtime.state.messages[conversation.conversationID] || [])
        .filter(message => ids.has(message.clientMsgID) && message.sendID === runtime.state.session?.userID &&
          message.recvID === receipt.userID && !message.groupID && message.status === 2 && !message.isRead)
      if (messages.length)
        runtime.addMessages(conversation.conversationID, messages.map(message => ({ ...message, isRead: true })))
    }
  })
  on('onRecvGroupReadReceipt', data => {
    const receipt = data as {
      conversationID?: string
      groupMessageReadInfo?: Array<{
        clientMsgID?: string
        hasReadCount?: number
        unreadCount?: number
      }>
    }
    if (!receipt?.conversationID || !Array.isArray(receipt.groupMessageReadInfo))
      return
    for (const item of receipt.groupMessageReadInfo)
      if (item.clientMsgID && Number.isSafeInteger(item.hasReadCount) && Number.isSafeInteger(item.unreadCount) && (item.hasReadCount || 0) >= 0 && (item.unreadCount || 0) >= 0)
        runtime.syncMessageReaders(receipt.conversationID, item.clientMsgID, item.hasReadCount!, item.unreadCount!)
    const conversation = runtime.state.conversations.find(item => item.conversationID === receipt.conversationID && !!item.groupID)
    if (!conversation)
      return
    const allReadIDs = new Set(receipt.groupMessageReadInfo
      .filter(item => item.clientMsgID && item.hasReadCount && item.unreadCount === 0)
      .map(item => item.clientMsgID!))
    if (!allReadIDs.size)
      return
    const messages = (runtime.state.messages[conversation.conversationID] || [])
      .filter(message => allReadIDs.has(message.clientMsgID) && message.sendID === runtime.state.session?.userID &&
        message.groupID === conversation.groupID && message.status === 2 && !message.isRead)
    if (messages.length)
      runtime.addMessages(conversation.conversationID, messages.map(message => ({ ...message, isRead: true })))
  })
  // The chat server's online-only notice that a group member's read position moved past
  // messages this user sent (chat: internal/api/chat/group_read_webhook.go). OpenIM itself pushes
  // nothing to the sender when a member reads.
  on('onRecvCustomBusinessMessage', data => {
    if (e2eeDevicesChanged(data, runtime.state.session?.userID)) {
      void checkDevice().then(async active => {
        if (active)
          await synchronizeAccountDevices()
      }).catch(reportEncryptionFailure)
      return
    }
    // A member change (rekey when someone left, copies for new members).
    const rosterConversationID = e2eeRosterConversation(data)
    if (rosterConversationID) {
      void synchronizeEncryption(rosterConversationID, true).catch(reportEncryptionFailure)
      return
    }
    // A new group-key version or copy for this account: fetch it, nothing else changed.
    const keyConversationID = e2eeGroupKeyConversation(data)
    if (keyConversationID) {
      void synchronizeEncryption(keyConversationID, false).catch(reportEncryptionFailure)
      return
    }
    const call = callNotice(data)
    if (call) {
      callChanged(call)
      return
    }
    const notice = groupReadNotice(data)
    const known = !!notice && runtime.state.conversations.some(item => item.conversationID === notice.conversationID && !!item.groupID)
    // Shows whether a pushed read notice reaches JS and names a group chat this user has.
    diagnostic('IMReadPush', { shape: typeof data, parsed: !!notice, known })
    if (notice && known)
      runtime.readersChanged(notice.conversationID)
  })
  // Only messages arriving now are announced; offline ones come in a batch after reconnecting.
  const receiveNow = (data: unknown) => {
    receive(data)
    announceMessages((Array.isArray(data) ? data : [data]) as IMMessage[], runtime)
  }
  on('onRecvNewMessage', receiveNow)
  on('onRecvNewMessages', receiveNow)
  on('onRecvOfflineNewMessage', receive)
  on('onRecvOfflineNewMessages', receive)
  return () => disposers.forEach(dispose => dispose())
}
