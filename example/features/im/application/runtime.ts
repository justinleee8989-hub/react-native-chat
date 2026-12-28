import { mergeMessages, routeMessages } from '../domain/model'
import type { SavedAccount } from '../domain/saved-accounts'
import type { Conversation, GroupMessageReadGuard, GroupMessageReadInfo, IMMessage, ServerConfig, Session } from '../domain/types'
import { applyEncryptedControls, refreshEncryptedReplies } from '../e2ee/message-projection'
import type { HomeSnapshot } from '../infrastructure/storage/home-snapshot'
import { isProductError, ProductError, refusedByPeer } from '../shared/product-error.ts'
import { type ConnectionStatus, offlineStatus, offlineWorded } from './connection-status'
import { trimMessageCache } from './message-cache'

interface State {
  startupSnapshot?: HomeSnapshot
  initialized: boolean
  session?: Session
  config: ServerConfig
  status: ConnectionStatus
  busy: boolean
  /** A failure or warning to show, as the failure itself (put into words by the screen); empty when none. */
  error: unknown
  /**
   * A failure of the app's own background work on the chat list (a refresh, a sync, edits it could
   * not fetch): said on the chat list only, not inside a chat, and not while offline, when the header
   * already says 未连接. Empty when none.
   */
  syncError: unknown
  /**
   * Attachments waiting to send could not be read back from this device (`restoreAttachmentBatches`).
   * Kept apart from `syncError`: it is not the network's, so no refresh or reconnect clears it; only
   * restoring them does (the chat list offers to retry).
   */
  attachmentsUnrestored?: boolean
  /** The desktop app could not read its key from the system keyring while opening the saved login. */
  keyringFailed?: boolean
  /**
   * Signed in with the password, but this device has encryption still to turn on and the account
   * has it on other devices: one of them lets it in (or the recovery code does, or the user goes on
   * without) before it takes its IM token, as that signs out the account's other device on this
   * platform. Nothing of it is saved until then (`finishDeviceApproval` in store.ts).
   */
  deviceApproval?: { session: Session, account: string, deletionCanceled?: boolean, approvalRequired?: boolean }
  /** Signing in called off the account's deletion (注销账号); the app says so once. */
  deletionCanceled?: boolean
  /**
   * Per conversation, the newest message sent offline that the SDK never had (`hold` in messaging):
   * the chat list shows it, failed, where the SDK's last message would be older.
   */
  heldMessages?: Record<string, IMMessage>
  /** 多账号: every account signed in on this device, the one in use among them. */
  accounts?: SavedAccount[]
  /** The account last signed in on this device, kept through sign-out to fill the login page. */
  lastAccount?: { account: string }
  /**
   * Signed in, but the IM server could not be reached: the app shows what it has while the store
   * connects again by itself (see `connect` in store.ts).
   */
  offline?: boolean
  conversationsLoaded?: boolean
  conversations: Conversation[]
  messages: Record<string, IMMessage[]>
  messageReadInfo: Record<string, Record<string, GroupMessageReadInfo>>
  /**
   * The read counts kept from the last run (the home snapshot): shown until the chat server gives
   * one (`messageReadInfo`), which it cannot offline. Not asked from: the chat still asks on opening.
   */
  savedReadInfo?: Record<string, Record<string, GroupMessageReadInfo>>
  /** Bumped when the server says someone's read position moved in a group (see readersChanged). */
  readersChanged?: Record<string, number>
  historyLoading?: Record<string, boolean>
  historyPaging?: Record<string, boolean>
  historyEnd: Record<string, boolean>
  /**
   * Chats with an unread message that mentions this user (`me`) or everyone (`all`), for the chat
   * list's 有人@我. Worked out here from the decrypted messages: the server cannot read a mention.
   */
  mentioned?: Record<string, 'me' | 'all'>
}

export function createRuntime (config: ServerConfig) {
  let state: State = {
    initialized: false,
    config,
    status: 'signedOut',
    busy: false,
    error: '',
    syncError: '',
    conversationsLoaded: false,
    conversations: [],
    messages: {},
    messageReadInfo: {},
    historyEnd: {},
    historyLoading: {},
    historyPaging: {},
  }
  const listeners = new Set<() => void>()
  let activeID = ''
  const activeListeners = new Set<() => void>()
  const accesses = new Map<string, true>()
  /**
   * Per conversation and target, the encrypted edits and revocations seen so far. History comes
   * newest first, so a control often arrives before its target; and a reread of the target from the
   * SDK is the original again. Kept while the conversation's messages are, and applied every time.
   */
  const controls = new Map<string, Map<string, IMMessage[]>>()

  function update (patch: Partial<State>) {
    if (patch.messages && !Object.keys(patch.messages).length)
      accesses.clear()
    const resetReadInfo = !!patch.messages && Object.keys(patch.messages).length === 0
    const messageReadInfo = patch.messageReadInfo ?? (resetReadInfo ? {} : state.messageReadInfo)
    // Nothing changed, nothing said: every listener re-renders a screen (`useOpenIM`), and the
    // SDK's events, refreshes and syncs often bring what the store already has.
    if (messageReadInfo === state.messageReadInfo && (Object.keys(patch) as (keyof State)[]).every(key => key === 'messageReadInfo' || patch[key] === state[key]))
      return
    state = { ...state, ...patch, messageReadInfo }
    listeners.forEach(listener => listener())
  }
  function reportError (error: unknown) {
    // Offline, every request fails, mostly with a generic SDK error: say why instead. A failure the app
    // words itself (录音太短, no microphone) is not the connection's, and is said as it is; one that
    // offline only stands for the connection is worded so where it is made (`accessRefusal`).
    update({ error: offlineWorded(error, state.status) || new ProductError('error.generic') })
  }
  /**
   * A message that failed to send: it says so itself (未发送, with its retry) and the header says
   * 未连接, so offline only a failure the app words itself (the quoted message gone) is said.
   */
  function reportSendError (error: unknown) {
    // A send the user stopped (✕) is not a failure to say: the message shows it failed, with its retry.
    if (isProductError(error) && error.key === 'send.canceled')
      return
    // Refused by the peer (1302 / 1303): the message says why under itself, said once there only.
    if (refusedByPeer(error))
      return
    if (state.status !== offlineStatus || (isProductError(error) && error.key !== 'status.offline')) {
      reportError(error)
      lastSendError = state.error
    }
  }
  // What the last failed send put on the chat's banner. A message sent after it (a retry, the next
  // one) takes it down: the connection is back, and a message still failed says so on itself.
  let lastSendError: unknown
  function sendSucceeded () {
    if (lastSendError !== undefined && state.error === lastSendError)
      update({ error: '' })
    lastSendError = undefined
  }
  /** A failure of background work on the chat list (`syncError`); offline it is not said at all. */
  function reportSyncError (error: unknown) {
    if (state.status !== offlineStatus)
      update({ syncError: error || new ProductError('error.generic') })
  }
  /**
   * A conversation the store already has, unchanged, stays the same object, and an unchanged list
   * the same array: a refresh or a sync that brings nothing new re-renders nothing.
   */
  function mergeConversations (incoming: Conversation[]) {
    const map = new Map(state.conversations.map(item => [item.conversationID, item]))
    let changed = false
    for (const item of incoming) {
      const existing = map.get(item.conversationID)
      if (existing && sameFields(existing, item))
        continue
      map.set(item.conversationID, item)
      changed = true
    }
    if (changed)
      update({ conversations: [...map.values()] })
    drainMessages()
  }
  function touchMessageCache (id: string) {
    accesses.delete(id)
    accesses.set(id, true)
  }
  function boundMessages (source = state.messages) {
    for (const id of accesses.keys())
      if (!source[id])
        accesses.delete(id)
    for (const id of controls.keys())
      if (!source[id])
        controls.delete(id)
    const result = trimMessageCache(source, runtime.activeID, [...accesses.keys()], Object.keys(state.historyLoading || {}).filter(id => state.historyLoading?.[id]))
    if (!result.truncated.length)
      return { messages: result.messages }
    const historyEnd = { ...state.historyEnd }
    const messageReadInfo = { ...state.messageReadInfo }
    for (const id of result.truncated) {
      historyEnd[id] = false
      const kept = result.messages[id]
      // Only what was cut goes: the newest rows stay, and their read counts with them. Dropping the
      // whole chat's counts when a call's record trimmed the group behind the call screen left the
      // latest own message at 0 人已读 (2026-12-16).
      const counts = messageReadInfo[id]
      if (kept && counts) {
        const ids = new Set(kept.map(row => row.clientMsgID))
        const left = Object.fromEntries(Object.entries(counts).filter(([messageID]) => ids.has(messageID)))
        if (Object.keys(left).length)
          messageReadInfo[id] = left
        else
          delete messageReadInfo[id]
      } else {
        delete messageReadInfo[id]
      }
      if (!kept)
        accesses.delete(id)
    }
    return { messages: result.messages, historyEnd, messageReadInfo }
  }
  function pruneMessageCache () {
    const patch = boundMessages()
    if (patch.messages !== state.messages)
      update(patch)
  }
  function addMessages (id: string, incoming: IMMessage[]) {
    touchMessageCache(id)
    const known = controls.get(id) ?? new Map<string, IMMessage[]>()
    for (const control of incoming) {
      const target = control.encryptedControl?.target
      if (!target)
        continue
      const list = known.get(target) ?? []
      if (!list.some(item => item.clientMsgID === control.clientMsgID))
        known.set(target, [...list, control])
    }
    if (known.size)
      controls.set(id, known)
    let merged = mergeMessages(state.messages[id] || [], incoming.filter(message => !message.encryptedControl))
    if (known.size)
      merged = merged.map(source => known.has(source.clientMsgID) ? applyEncryptedControls(source, known.get(source.clientMsgID)!, state.session?.userID || '') : source)
    update(boundMessages({ ...state.messages, [id]: refreshEncryptedReplies(merged) }))
  }
  function syncMessageReaders (conversationID: string, messageID: string, readCount: number, unreadCount: number, guard?: GroupMessageReadGuard) {
    if (!Number.isSafeInteger(readCount) || readCount < 0 || !Number.isSafeInteger(unreadCount) || unreadCount < 0)
      return
    if (guard && (state.messageReadInfo[conversationID]?.[messageID] !== guard.readInfo || state.session?.userID !== guard.userID || state.session?.imToken !== guard.imToken || state.session?.chatToken !== guard.chatToken))
      return
    const conversation = state.conversations.find(item => item.conversationID === conversationID && !!item.groupID)
    const message = state.messages[conversationID]?.find(item => item.clientMsgID === messageID)
    if (!conversation?.groupID || !message || message.groupID !== conversation.groupID || message.sendID !== state.session?.userID || message.status !== 2)
      return
    // Unchanged counts leave the store alone: the chat page asks again on every read notice and on
    // returning to the foreground, and every store update re-renders the screens that read it.
    const existing = state.messageReadInfo[conversationID]?.[messageID]
    if (existing && existing.readCount === readCount && existing.unreadCount === unreadCount)
      return
    const messageReadInfo = {
      ...state.messageReadInfo,
      [conversationID]: { ...state.messageReadInfo[conversationID], [messageID]: { readCount, unreadCount } },
    }
    update({ messageReadInfo })
  }
  /**
   * A group member's read position moved (the chat server's `group_read_progress` notification):
   * the open chat asks for the read count of the latest own message again.
   */
  function readersChanged (conversationID: string) {
    update({ readersChanged: { ...state.readersChanged, [conversationID]: (state.readersChanged?.[conversationID] || 0) + 1 } })
  }
  function clearMessageReadInfo (conversationID: string) {
    if (!state.messageReadInfo[conversationID] && !state.savedReadInfo?.[conversationID])
      return
    const messageReadInfo = { ...state.messageReadInfo }
    delete messageReadInfo[conversationID]
    const savedReadInfo = state.savedReadInfo && { ...state.savedReadInfo }
    if (savedReadInfo)
      delete savedReadInfo[conversationID]
    update({ messageReadInfo, savedReadInfo })
  }
  function drainMessages () {
    const routed = routeMessages(
      runtime.pendingMessages,
      state.conversations,
      state.session?.userID || ''
    )
    runtime.pendingMessages = routed.remaining
    for (const [id, messages] of Object.entries(routed.byConversation))
      addMessages(id, messages)
  }

  const runtime = {
    get state() {
      return state
    },
    generation: 0,
    /** The chat on screen, '' for none. Not part of the state: `subscribeActive` hears it change. */
    get activeID() {
      return activeID
    },
    set activeID(id: string) {
      if (id === activeID)
        return
      activeID = id
      activeListeners.forEach(listener => listener())
    },
    /**
     * Where the SDK's own connection to the server stands, from its events. A refresh answered from
     * the SDK's local database says nothing about it, and must not say 已连接 over it (`refresh`).
     */
    link: 'unknown' as 'unknown' | 'connecting' | 'connected' | 'failed',
    historyRevision: {} as Record<string, number>,
    pendingMessages: [] as IMMessage[],
    update,
    reportError,
    reportSyncError,
    reportSendError,
    sendSucceeded,
    mergeConversations,
    addMessages,
    touchMessageCache,
    pruneMessageCache,
    syncMessageReaders,
    readersChanged,
    clearMessageReadInfo,
    drainMessages,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    snapshot: () => state,
    subscribeActive: (listener: () => void) => {
      activeListeners.add(listener)
      return () => {
        activeListeners.delete(listener)
      }
    },
  }
  return runtime
}
export type Runtime = ReturnType<typeof createRuntime>

/** Whether two records hold the same values under the same keys (one level deep). */
export function sameFields (a: object, b: object) {
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left)
  return keys.length === Object.keys(right).length && keys.every(key => Object.is(left[key], right[key]))
}
