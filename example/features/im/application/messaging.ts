import { withForwardOrigin } from '../domain/forward-origin'
import { compareNewestFirst } from '../domain/model.ts'
import type { IMClient, IMMessage, MediaInput, Conversation, LocationInput, ContactCard } from '../domain/types'
import { applyEncryptedControls, encryptedEditControl, revokedEncryptedMessage } from '../e2ee/message-projection.ts'
import { requiresEncryptedTransport } from '../e2ee/protected-message.ts'
import { createAttachmentBatchManager } from '../messages/attachment-batch'
import type { AttachmentPersistence } from '../messages/attachment-batch'
import { attachReply, validateLocation } from '../messages/composer'
import type { MessageExtra } from '../messages/extras'
import { projectMessage, searchableText, sdkMessageWithProjection } from '../messages/projection'
import { ProductError } from '../shared/product-error.ts'
import { offlineStatus } from './connection-status'
import type { Runtime } from './runtime'

/** A message sent offline that the SDK never had (`createMessaging`'s `held`), with its conversation. */
export interface HeldMessage {
  conversationID: string
  message: IMMessage
}
/** Keeps held messages on this device, per account and server (`scope`), across restarts. */
export interface MessageOutbox {
  load: (scope: string) => Promise<HeldMessage[]>
  save: (scope: string, held: HeldMessage) => Promise<void>
  remove: (scope: string, clientMsgID: string) => Promise<void>
}

export interface MessageProjectionService {
  load: (conversationID: string, messageIDs: string[]) => Promise<Record<string, MessageExtra>>
}
const SEARCH_PAGE_SIZE = 30
const SEARCH_MAX_PAGES = 10000
/** The longest a page of history is waited for (`loadHistory`); the SDK's own server wait is 10s. */
export const HISTORY_TIMEOUT = 12000
/** A page of history not read within `HISTORY_TIMEOUT`: it stops loading (`reportHistoryError`). */
export const historyTimedOut = new Error('history timed out')
// How long a message sent offline waits for the connection before it is shown failed (`connectionWithin`).
const OFFLINE_SEND_WAIT = 10000
function compareMessagesNewestFirst (a: IMMessage, b: IMMessage) {
  if (a.seq !== undefined && b.seq !== undefined && a.seq !== b.seq)
    return b.seq - a.seq
  return (b.sendTime || b.createTime || 0) - (a.sendTime || a.createTime || 0) || b.clientMsgID.localeCompare(a.clientMsgID)
}

export function createMessaging (runtime: Runtime, client: IMClient, beforeRetry?: (message: IMMessage) => Promise<void>, projection?: MessageProjectionService, persistence?: AttachmentPersistence, reconcile?: (conversationID: string, message: IMMessage) => Promise<boolean>, outbox?: MessageOutbox) {
  const historyPending = new Set<string>()
  const historyCursors = new Map<string, string>()
  const cursorKey = (id: string) => `${runtime.generation}:${runtime.historyRevision?.[id] || 0}:${id}`
  const historyCursor = (id: string, messages: IMMessage[]) => historyCursors.get(cursorKey(id)) ?? messages.filter(message => !message.encryptedPending).sort(compareMessagesNewestFirst).at(-1)?.clientMsgID ?? ''
  const historyWaiters = new Map<string, Set<(failed: boolean, error?: unknown) => void>>()
  const sending = new Set<string>()
  // Messages sent offline and never handed to the SDK, by clientMsgID: on this device only, failed,
  // until the user retries them (`outbox` keeps them across restarts). An attachment's message is
  // not: its batch keeps it, with the file.
  const held = new Map<string, HeldMessage>()
  const scope = () => runtime.state.session ? JSON.stringify([runtime.state.config.api, runtime.state.config.ws, runtime.state.session.userID]) : ''
  const attachmentBatches = createAttachmentBatchManager({
    getEpoch: () => runtime.generation,
    requiresProtection: id => protectsConversation(id),
    getScope: scope,
    persistence,
    reconcile,
    createMedia: async (media, reply, id) => attachReply(await createComposerMedia(id, media), reply),
    createText: (text, reply, id) => createComposerText(id, text, reply),
    send: (id, message) => send(id, message, { keep: false }),
  })
  /** The preview of an encrypted latest message, with its author's edit if chat keeps one. */
  async function encryptedPreview (conversation: Conversation, latest: IMMessage, epoch: number) {
    if (!projection || latest.encryptedUnavailable || ![101, 106, 114].includes(latest.contentType))
      return conversation
    try {
      const extra = (await projection.load(conversation.conversationID, [latest.clientMsgID]))[latest.clientMsgID]
      const text = extra?.cipher && extra.editedAt ? await openEncryptedEdit(conversation.conversationID, latest, extra.cipher, extra.editedAt) : undefined
      if (epoch !== runtime.generation || !text)
        return conversation
      const edited = applyEncryptedControls(latest, [encryptedEditControl(latest, text, extra!.editedAt!)], runtime.state.session?.userID || '')
      return { ...conversation, latestMsg: JSON.stringify(edited) }
    } catch {
      // As for plaintext previews: the next refresh fetches the edit; meanwhile keep the one shown.
      const previous = runtime.state.conversations.find(item => item.conversationID === conversation.conversationID)
      try {
        const previousLatest = previous?.latestMsg ? JSON.parse(previous.latestMsg) as IMMessage : undefined
        if (previousLatest?.clientMsgID === latest.clientMsgID && previousLatest.projection)
          return { ...conversation, latestMsg: previous!.latestMsg }
      } catch { /* Keep the SDK preview if the previous preview cannot be parsed. */ }
      return conversation
    }
  }
  async function refresh () {
    const epoch = runtime.generation
    let offset = 0
    let page: Conversation[]
    do {
      page = await client.conversations(offset)
      if (epoch !== runtime.generation)
        return
      if (projection && page.length)
        page = await Promise.all(page.map(async conversation => {
          let latest: IMMessage | undefined
          try {
            latest = conversation.latestMsg ? JSON.parse(conversation.latestMsg) as IMMessage : undefined
          } catch { /* Invalid previews are left as provided by the SDK. */ }
          if (!latest || latest.status !== 2 || latest.contentType >= 1000)
            return conversation
          if (latest.encryptedText)
            return encryptedPreview(conversation, latest, epoch)
          try {
            const extra = (await projection.load(conversation.conversationID, [latest.clientMsgID]))[latest.clientMsgID]
            if (epoch !== runtime.generation)
              return conversation
            const projected = projectMessage(latest, extra)
            if (projected.projection)
              return { ...conversation, latestMsg: JSON.stringify(projected) }
          } catch {
            // Not said: the user can do nothing about it, and the next refresh (a sync, a new message)
            // fetches the edits. Meanwhile the preview keeps the edit it had, or shows the SDK's.
            const previous = runtime.state.conversations.find(item => item.conversationID === conversation.conversationID)
            try {
              const previousLatest = previous?.latestMsg ? JSON.parse(previous.latestMsg) as IMMessage : undefined
              if (previousLatest?.clientMsgID === latest?.clientMsgID && previousLatest.projection)
                return { ...conversation, latestMsg: previous!.latestMsg }
            } catch { /* Keep the SDK preview if the previous preview cannot be parsed. */ }
          }
          return conversation
        }))
      if (epoch !== runtime.generation)
        return
      runtime.mergeConversations(page)
      offset += page.length
    } while (page.length === 100)
    if (epoch === runtime.generation)
      runtime.update({ conversationsLoaded: true })
  }
  async function openConversation (userID: string, sessionType = 1) {
    const epoch = runtime.generation
    const conversation = await client.conversation(userID.trim(), sessionType)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedRetry')
    runtime.mergeConversations([conversation])
    return conversation.conversationID
  }
  async function loadHistory (id: string, earlier = false) {
    runtime.touchMessageCache(id)
    const revision = runtime.historyRevision?.[id] || 0
    const key = `${runtime.generation}:${revision}:${id}`
    if (historyPending.has(key))
      return new Promise<void>((resolve, reject) => {
        const waiters = historyWaiters.get(key) || new Set<(failed: boolean, error?: unknown) => void>()
        waiters.add((failed, error) => failed ? reject(error) : resolve())
        historyWaiters.set(key, waiters)
      })
    historyPending.add(key)
    runtime.update({
      historyLoading: { ...runtime.state.historyLoading, [id]: true },
      historyPaging: { ...runtime.state.historyPaging, [id]: earlier },
    })
    const epoch = runtime.generation
    const messages = runtime.state.messages[id] || []
    const protectedPending = new Map(messages.filter(message => message.encryptedPending).map(message => [message.clientMsgID, message]))
    let failure: unknown
    try {
      const conversation = runtime.state.conversations.find(item => item.conversationID === id)
      if (!earlier && conversation && client.protectedPendingMessages) {
        const pending = await client.protectedPendingMessages(conversation)
        if (epoch !== runtime.generation || revision !== (runtime.historyRevision?.[id] || 0))
          return
        const present = new Map((runtime.state.messages[id] || []).map(message => [message.clientMsgID, message]))
        for (const message of pending)
          protectedPending.set(message.clientMsgID, message)
        const restored = pending.filter(message => {
          const existing = present.get(message.clientMsgID)
          return !existing || (existing.status !== 2 && !sending.has(message.clientMsgID))
        }).map(message => ({ ...message, encryptedUnavailable: undefined }))
        if (restored.length)
          runtime.addMessages(id, restored)
      }
      const apply = (result: Awaited<ReturnType<IMClient['history']>>) => {
        if (epoch !== runtime.generation || revision !== (runtime.historyRevision?.[id] || 0))
          return
        if (result.cursor)
          historyCursors.set(key, result.cursor)
        else
          historyCursors.delete(key)
        const present = new Map((runtime.state.messages[id] || []).map(message => [message.clientMsgID, message]))
        const loaded = (result.messageList || []).map(message => {
          // A failed SDK row cannot replace the durable retry route, or undo a
          // retry that completed while this history request was in flight.
          const pending = protectedPending.get(message.clientMsgID)
          return pending && message.status !== 2
            ? (present.get(message.clientMsgID) ?? pending)
            : { ...message, encryptedPending: undefined }
        })
        runtime.addMessages(id, loaded)
        showHeld(id, result.messageList || [], !earlier)
        runtime.update({
          historyEnd: {
            ...runtime.state.historyEnd,
            [id]: result.isEnd || !result.messageList?.length,
          },
        })
      }
      // Offline the SDK fills gaps in the history from the server, retrying for minutes; past this the
      // chat stops loading. What the SDK reads in the end is still shown, if it comes.
      let timer: ReturnType<typeof setTimeout> | undefined
      const read = client.history(
        id,
        earlier ? historyCursor(id, messages) : ''
      )
      const result = await Promise.race([
        read,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            read.then(apply, () => {})
            reject(historyTimedOut)
          }, HISTORY_TIMEOUT)
        }),
      ]).finally(() => clearTimeout(timer))
      apply(result)
    } catch (error) {
      failure = error
      throw error
    } finally {
      if (epoch === runtime.generation && revision === (runtime.historyRevision?.[id] || 0))
        runtime.update({
          historyLoading: { ...runtime.state.historyLoading, [id]: false },
          historyPaging: { ...runtime.state.historyPaging, [id]: false },
        })
      historyPending.delete(key)
      historyWaiters.get(key)?.forEach(settle => settle(failure !== undefined, failure))
      historyWaiters.delete(key)
    }
  }
  async function ensureMessageLoaded (id: string, messageID: string) {
    const epoch = runtime.generation
    const seen = new Set<string>()
    let reachedEnd = false
    for (let page = 0; page < SEARCH_MAX_PAGES; page++) {
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedReopenMessages')
      if ((runtime.state.messages[id] || []).some(message => message.clientMsgID === messageID))
        return
      const before = runtime.state.messages[id] || []
      const beforeCursor = historyCursor(id, before)
      if (runtime.state.historyEnd?.[id]) {
        reachedEnd = true
        break
      }
      const startCursor = beforeCursor
      const requestKey = `${epoch}:${runtime.historyRevision?.[id] || 0}:${id}`
      await loadHistory(id, beforeCursor !== '')
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedReopenMessages')
      if ((runtime.state.messages[id] || []).some(message => message.clientMsgID === messageID))
        return
      const after = runtime.state.messages[id] || []
      const afterCursor = historyCursor(id, after)
      if (runtime.state.historyEnd?.[id] || !afterCursor) {
        reachedEnd = true
        break
      }
      if ((startCursor && afterCursor === startCursor) || seen.has(`${requestKey}:${afterCursor}`))
        throw new ProductError('history.localCursorStuck')
      seen.add(`${requestKey}:${afterCursor}`)
    }
    if (!reachedEnd)
      throw new ProductError('history.localScanLimit')
    throw new ProductError('history.messageNotLocal')
  }
  /**
   * A read of history the chat made by itself that failed while the server cannot be reached, or took
   * too long: the header already says 未连接, the chat shows what it has, and the sync after
   * reconnecting reads it again; an error on top would say the same twice.
   */
  function reportHistoryError (error: unknown) {
    const status = runtime.state.status
    if (error === historyTimedOut || status === offlineStatus || status === 'connecting')
      return
    runtime.reportError(error)
  }
  /** Earlier history the user asked for: a failure is said, offline as the want of the server. */
  function reportEarlierHistoryError (error: unknown) {
    runtime.reportError(error === historyTimedOut && runtime.state.status !== offlineStatus ? new ProductError('error.network') : error)
  }
  function focusConversation (id: string) {
    const epoch = runtime.generation
    const reportCurrentError = (error: unknown) => {
      if (epoch === runtime.generation)
        runtime.reportError(error)
    }
    const reportHistory = (error: unknown) => {
      if (epoch === runtime.generation)
        reportHistoryError(error)
    }
    runtime.activeID = id
    runtime.touchMessageCache(id)
    runtime.pruneMessageCache()
    void loadHistory(id).catch(reportHistory)
    const conversation = runtime.state.conversations.find(item => item.conversationID === id)
    if (conversation?.latestMsg || conversation?.unreadCount || runtime.state.messages[id]?.length)
      void client.read(id).catch(reportCurrentError)
    return () => {
      if (runtime.activeID === id)
        runtime.activeID = ''
    }
  }
  function protectsConversation (id: string): boolean {
    const destination = runtime.state.conversations.find(item => item.conversationID === id)
    return !!destination && !!client.protectsLocalOutbox?.(destination)
  }

  function checkMessageProtection (id: string, message: IMMessage) {
    if (requiresEncryptedTransport(message) && !protectsConversation(id))
      throw new ProductError('e2ee.messageUnsupported')
  }

  function createComposerText (id: string, text: string, quote?: IMMessage): Promise<IMMessage> {
    if (protectsConversation(id)) {
      if (!client.createProtectedText)
        throw new ProductError('e2ee.messageUnsupported')
      return client.createProtectedText(text, quote)
    }
    return quote ? client.createQuote(text, quote) : client.createText(text)
  }

  function createComposerMedia (id: string, media: MediaInput): Promise<IMMessage> {
    if (!protectsConversation(id))
      return client.createMedia(media)
    if (!client.createProtectedMedia)
      throw new ProductError('e2ee.messageUnsupported')
    return client.createProtectedMedia(media)
  }

  async function sendText (id: string, text: string) {
    const conversation = runtime.state.conversations.find(item => item.conversationID === id)
    if (!conversation || !runtime.state.session || !text.trim())
      return
    const epoch = runtime.generation
    const message = await createComposerText(id, text)
    if (epoch !== runtime.generation)
      return
    await retryMessage(id, message)
  }
  async function sendTextChecked (id: string, text: string, onShown?: () => void) {
    if (!text.trim())
      throw new ProductError('send.empty')
    const epoch = runtime.generation
    const message = await createComposerText(id, text)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    await sendPreparedChecked(id, message, onShown)
  }
  /**
   * Offline, whether the connection comes back within `wait` ms. The SDK, handed a message while
   * offline, keeps retrying for minutes and sends it when the connection is back, by then maybe after
   * the user saw it fail; so offline, a message waits here instead, and goes to the SDK only once
   * connected.
   */
  function connectionWithin (wait: number) {
    return new Promise<boolean>(resolve => {
      const done = (back: boolean) => {
        clearTimeout(timer)
        unsubscribe()
        resolve(back)
      }
      const timer = setTimeout(() => done(false), wait)
      const unsubscribe = runtime.subscribe(() => {
        if (runtime.state.status !== offlineStatus)
          done(true)
      })
    })
  }
  /** Tells the chat list each conversation's newest held message (`heldMessages`). */
  function publishHeld () {
    const newest: Record<string, IMMessage> = {}
    for (const { conversationID, message } of held.values())
      if (!newest[conversationID] || newest[conversationID].sendTime < message.sendTime)
        newest[conversationID] = message
    runtime.update({ heldMessages: newest })
  }
  /** Keeps a message that stayed offline on this device, failed, until the user retries it. */
  async function hold (id: string, message: IMMessage) {
    const kept = { conversationID: id, message: { ...message, status: 3 } }
    held.set(message.clientMsgID, kept)
    publishHeld()
    // Not kept, it is gone after a restart: said, offline too, so the user can copy it out first.
    await outbox?.save(scope(), kept).catch(() => {
      throw new ProductError('send.notKept')
    })
  }
  /** The SDK has the message from now on (or has it already, sent): this device no longer keeps it. */
  function release (clientMsgID: string) {
    if (!held.delete(clientMsgID))
      return
    publishHeld()
    // Left behind, it is dropped when its chat's history shows the SDK has it (`showHeld`).
    void outbox?.remove(scope(), clientMsgID).catch(() => undefined)
  }
  /**
   * After a page of a chat's history from the SDK: a held message the SDK has is let go, and the
   * others are put in the chat with its newest page (`newest`).
   */
  function showHeld (id: string, history: IMMessage[], newest: boolean) {
    const known = new Set(history.map(message => message.clientMsgID))
    const shown: IMMessage[] = []
    for (const [clientMsgID, kept] of held) {
      if (kept.conversationID !== id)
        continue
      if (known.has(clientMsgID))
        release(clientMsgID)
      else if (newest)
        shown.push(kept.message)
    }
    if (shown.length)
      runtime.addMessages(id, shown)
  }
  /** Reads back the held messages of the signed-in account. */
  async function restoreHeldMessages () {
    if (!outbox || !runtime.state.session)
      return
    const epoch = runtime.generation
    const restored = await outbox.load(scope())
    if (epoch !== runtime.generation)
      return
    for (const kept of restored) {
      held.set(kept.message.clientMsgID, kept)
      // Into a chat already open, unless it has the message: only its history from the SDK says
      // whether the SDK has it (`showHeld`), and a message shown failed must not hide one it sent.
      const shown = runtime.state.messages[kept.conversationID]
      if (shown && !shown.some(message => message.clientMsgID === kept.message.clientMsgID))
        runtime.addMessages(kept.conversationID, [kept.message])
    }
    publishHeld()
  }
  /**
   * `onShown`: the message is in the chat, as sending. From then on it stays there, failed if the send
   * fails, with its own retry: what the user typed is in the chat and no longer needs a draft.
   */
  function sendPreparedChecked (id: string, message: IMMessage, onShown?: () => void) {
    return send(id, message, { onShown, keep: true })
  }
  /** `keep`: a message that stays offline is held (`hold`); false when its caller keeps it (an attachment batch). */
  async function send (id: string, message: IMMessage, { onShown, keep }: { onShown?: () => void, keep: boolean }) {
    const conversation = runtime.state.conversations.find(item => item.conversationID === id)
    if (!conversation || !runtime.state.session)
      throw new ProductError('session.invalid')
    if (runtime.state.messages[id]?.some(item => item.clientMsgID === message.clientMsgID && item.status === 2))
      return
    const epoch = runtime.generation
    if (sending.has(message.clientMsgID))
      throw new ProductError('send.inProgress')
    sending.add(message.clientMsgID)
    try {
      checkMessageProtection(id, message)
      if (beforeRetry)
        await beforeRetry(message)
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedResend')
      checkMessageProtection(id, message)
      if (client.protectsLocalOutbox?.(conversation)) {
        if (!client.stageProtectedMessage)
          throw new ProductError('e2ee.messageUnsupported')
        // Releasing the composer draft must not precede the encrypted outbox commit.
        await client.stageProtectedMessage(message, conversation)
        if (epoch !== runtime.generation)
          throw new ProductError('session.changedResend')
        checkMessageProtection(id, message)
        if (!client.protectsLocalOutbox?.(conversation))
          throw new ProductError('e2ee.messageUnsupported')
      }
      runtime.addMessages(id, [{ ...message, status: 1 }])
      onShown?.()
      if (runtime.state.status === offlineStatus && !await connectionWithin(OFFLINE_SEND_WAIT)) {
        if (epoch !== runtime.generation)
          throw new ProductError('session.changedResend')
        checkMessageProtection(id, message)
        if (keep && !client.protectsLocalOutbox?.(conversation))
          await hold(id, message)
        throw new ProductError('status.offline')
      }
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedResend')
      checkMessageProtection(id, message)
      const sent = await client.send(message, conversation)
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedResend')
      runtime.addMessages(id, [sent])
    } catch (error) {
      if (epoch === runtime.generation)
        runtime.addMessages(id, [{ ...message, status: 3 }])
      throw error
    } finally {
      sending.delete(message.clientMsgID)
    }
  }
  function currentReplySource (id: string, sourceID: string, protectedSource = false) {
    const source = runtime.state.messages[id]?.find(item => item.clientMsgID === sourceID)
    if ((source?.encryptedText || protectedSource) && !protectsConversation(id))
      throw new ProductError('e2ee.messageUnsupported')
    if (!source || source.encryptedUnavailable || source.encryptedPending || source.status !== 2 || source.contentType >= 1000)
      throw new ProductError('send.quoteGone')
    return source
  }
  async function sendQuote (id: string, text: string, sourceID: string, onShown?: () => void) {
    const source = currentReplySource(id, sourceID)
    if (!runtime.state.session || !text.trim())
      throw new ProductError('send.invalidOrEmpty')
    const epoch = runtime.generation
    const extra = !source.encryptedText && projection ? (await projection.load(id, [sourceID]))[sourceID] : source.projection
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    const latest = currentReplySource(id, sourceID, source.encryptedText)
    const message = await createComposerText(id, text, sdkMessageWithProjection(latest, extra))
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    currentReplySource(id, sourceID, source.encryptedText || latest.encryptedText)
    await sendPreparedChecked(id, message, onShown)
  }
  function createProtectedForward (original: IMMessage): Promise<IMMessage> {
    if (original.encryptedAttachment && client.createProtectedMediaForward)
      return client.createProtectedMediaForward(original.encryptedAttachment)
    if ([106, 108, 109].includes(original.contentType) && client.createProtectedStructuredForward)
      return client.createProtectedStructuredForward(original)
    // A reply goes on as its own words: the quoted message stays in the chat it answered.
    const text = original.contentType === 101 ? original.textElem?.content : original.contentType === 114 ? original.quoteElem?.text : undefined
    if (!client.createProtectedText || !text)
      throw new ProductError('e2ee.messageUnsupported')
    return client.createProtectedText(text, undefined, true)
  }
  /** `origin`: who wrote it, kept on the copy (收藏夹 says 转发自 them). */
  async function forwardMessage (id: string, source: IMMessage, sourceConversationID: string, origin?: { userID: string, name: string }) {
    if (!runtime.state.session || typeof sourceConversationID !== 'string' || !sourceConversationID || source.status !== 2 || source.contentType >= 1000)
      throw new ProductError('forward.notAllowed')
    const epoch = runtime.generation
    const sourceID = source.clientMsgID
    const protectedDestination = protectsConversation(id)
    const selectedSource = () => {
      // IDs belong to a conversation. Never substitute a same-ID message from
      // another chat when the selected source has left the in-memory cache.
      const selected = runtime.state.messages[sourceConversationID]?.find(item => item.clientMsgID === sourceID) || source
      if (selected.status !== 2 || selected.contentType >= 1000)
        throw new ProductError('forward.notAllowed')
      if (!protectedDestination && (selected.encryptedText || source.encryptedText || selected.encryptedUnavailable || source.encryptedUnavailable))
        throw new ProductError('e2ee.messageUnsupported')
      return selected
    }
    const storedSource = selectedSource()
    const extra = !storedSource.encryptedText && projection ? (await projection.load(sourceConversationID, [sourceID]))[sourceID] : storedSource.projection
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedRetry')
    const latest = selectedSource()
    const original = sdkMessageWithProjection(latest, extra)
    const created = protectedDestination
      ? await createProtectedForward(original)
      : await client.createForward(original)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedRetry')
    selectedSource()
    const message = origin ? { ...created, ex: withForwardOrigin(created.ex, origin) } : created
    await retryMessage(id, message)
    if (runtime.state.messages[id]?.find(item => item.clientMsgID === message.clientMsgID)?.status !== 2)
      throw new ProductError('forward.failed')
  }
  /**
   * An edit of the user's own encrypted message, sealed for chat's edit record. It is kept beside
   * the message, as plaintext edits are, and never sent as a message of its own: that would count
   * as unread for everyone in the chat and be pushed to them.
   */
  async function sealEncryptedEdit (id: string, messageID: string, text: string) {
    const source = runtime.state.messages[id]?.find(item => item.clientMsgID === messageID)
    const conversation = runtime.state.conversations.find(item => item.conversationID === id)
    if (!source || !conversation || !client.sealProtectedEdit || source.sendID !== runtime.state.session?.userID || source.status !== 2 ||
      !source.encryptedText || source.encryptedUnavailable || ![101, 106, 114].includes(source.contentType) || !text.trim())
      throw new ProductError('extras.cantEdit')
    const epoch = runtime.generation
    const sealed = await client.sealProtectedEdit(conversation, messageID, text)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    return sealed
  }
  /** An edit chat keeps sealed for `source`, verified as its author's; undefined when it does not verify. */
  async function openEncryptedEdit (id: string, source: Pick<IMMessage, 'clientMsgID' | 'sendID'>, sealed: string, at: number) {
    if (!client.openProtectedEdit)
      return undefined
    try {
      return await client.openProtectedEdit(id, source, sealed, at)
    } catch {
      // Not the author's, or not readable here: the message keeps what it said.
      return undefined
    }
  }
  /** Shows a verified edit on the loaded message, its quotes, forwards and the chat list preview. */
  function applyEncryptedEdit (id: string, source: Pick<IMMessage, 'clientMsgID' | 'sendID'>, text: string, at: number) {
    runtime.addMessages(id, [encryptedEditControl(source, text, at)])
  }
  /** OpenIM's own revocation, for encrypted messages too: it says only which message it was, takes
   * the ciphertext off the server and, unlike a message of its own, never counts as unread. */
  async function revokeMessage (id: string, messageID: string) {
    const source = runtime.state.messages[id]?.find(item => item.clientMsgID === messageID)
    if (!source || source.sendID !== runtime.state.session?.userID || source.status !== 2)
      throw new ProductError('revoke.ownOnly')
    const epoch = runtime.generation
    const revision = runtime.historyRevision?.[id] || 0
    await client.revoke(id, messageID)
    // The screen says 你撤回了… in the current language; no name is stored.
    const detail = JSON.stringify({ revokedBySelf: true })
    if (epoch === runtime.generation && revision === (runtime.historyRevision?.[id] || 0))
      runtime.addMessages(id, [source.encryptedText || source.encryptedUnavailable
        ? revokedEncryptedMessage(source, detail)
        : { ...source, contentType: 2101, notificationElem: { detail } }])
  }
  async function searchMessages (id: string, keyword: string, page = 1) {
    if (!runtime.state.session || !keyword.trim())
      return { messages: [], total: 0 }
    const epoch = runtime.generation
    if (protectsConversation(id)) {
      const result = await client.search(id, keyword, page)
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedSearch')
      return result
    }
    const normalized = keyword.trim().toLocaleLowerCase()
    const byID = new Map<string, IMMessage>()
    const visitedCursors = new Set<string>()
    let cursor = ''
    let reachedEnd = false
    for (let index = 0; index < SEARCH_MAX_PAGES; index++) {
      const result = await client.history(id, cursor)
      if (epoch !== runtime.generation)
        throw new ProductError('session.changedSearch')
      const batch = result.messageList || []
      for (const message of batch)
        if (message.clientMsgID)
          byID.set(message.clientMsgID, { ...byID.get(message.clientMsgID), ...message })
      if (result.isEnd || (batch.length === 0 && !result.cursor)) {
        reachedEnd = true
        break
      }
      const ordered = [...batch].sort(compareMessagesNewestFirst)
      const next = result.cursor || ordered[ordered.length - 1]?.clientMsgID
      if (!next || next === cursor || visitedCursors.has(next))
        throw new ProductError('search.localCursorStuck')
      visitedCursors.add(next)
      cursor = next
    }
    if (!reachedEnd)
      throw new ProductError('search.localScanLimit')
    const candidates = [...byID.values()]
    const eligible = candidates.filter(message => !message.encryptedText && !message.encryptedUnavailable && message.status === 2 && message.contentType < 1000)
    const projectionIDs = eligible.flatMap(message => [message.clientMsgID, ...(message.quoteElem?.quoteMessage?.clientMsgID ? [message.quoteElem.quoteMessage.clientMsgID] : [])])
    const extras: Record<string, MessageExtra> = projection && projectionIDs.length
      ? await projection.load(id, projectionIDs)
      : {}
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedSearch')
    const matches = candidates.map(message => message.encryptedText ? message : projectMessage(message, extras[message.clientMsgID], extras))
      .filter(message => searchableText(message).toLocaleLowerCase().includes(normalized))
      .sort(compareNewestFirst)
    const start = (Math.max(1, Math.floor(page)) - 1) * SEARCH_PAGE_SIZE
    return { messages: matches.slice(start, start + SEARCH_PAGE_SIZE), total: matches.length }
  }
  async function replySource (id: string, sourceID?: string) {
    if (!sourceID)
      return undefined
    const epoch = runtime.generation
    const source = currentReplySource(id, sourceID)
    const extra = !source.encryptedText && projection ? (await projection.load(id, [sourceID]))[sourceID] : source.projection
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    return sdkMessageWithProjection(currentReplySource(id, sourceID, source.encryptedText), extra)
  }
  async function sendLocation (id: string, location: LocationInput, sourceID?: string) {
    const epoch = runtime.generation
    const source = await replySource(id, sourceID)
    const message = await client.createLocation(validateLocation(location))
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    if (sourceID)
      currentReplySource(id, sourceID, source?.encryptedText)
    await sendPreparedChecked(id, attachReply(message, source))
  }
  async function sendCard (id: string, card: ContactCard, sourceID?: string) {
    if (!card.userID.trim() || !card.nickname.trim())
      throw new ProductError('send.pickValidContact')
    const epoch = runtime.generation
    const source = await replySource(id, sourceID)
    const message = await client.createCard(card)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    if (sourceID)
      currentReplySource(id, sourceID, source?.encryptedText)
    await sendPreparedChecked(id, attachReply(message, source))
  }
  async function sendMedia (id: string, media: MediaInput, sourceID?: string) {
    // The official recorder releases its take at submit; retain audio before SDK creation.
    if (media.type === 'audio')
      return sendAttachmentBatchChecked(id, [media], '', sourceID)
    if (
      !runtime.state.session ||
      !runtime.state.conversations.some(item => item.conversationID === id)
    )
      throw new ProductError('session.invalid')
    const epoch = runtime.generation
    const source = await replySource(id, sourceID)
    const message = attachReply(await createComposerMedia(id, media), source)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    if (sourceID)
      currentReplySource(id, sourceID, source?.encryptedText)
    return sendPreparedChecked(id, message)
  }
  async function sendAttachmentBatchChecked (id: string, media: MediaInput[], caption = '', sourceID?: string) {
    const batch = await createAttachmentBatch(id, media, caption, sourceID)
    await runAttachmentBatch(batch.id)
  }
  async function createAttachmentBatch (id: string, media: MediaInput[], caption = '', sourceID?: string) {
    if (!runtime.state.session || !runtime.state.conversations.some(item => item.conversationID === id))
      throw new ProductError('session.invalid')
    const epoch = runtime.generation
    const source = await replySource(id, sourceID)
    if (epoch !== runtime.generation)
      throw new ProductError('session.changedResend')
    if (protectsConversation(id))
      return attachmentBatches.create(id, media, caption, source, false)
    return persistence ? attachmentBatches.enqueue(id, media, caption, source) : attachmentBatches.create(id, media, caption, source)
  }
  function getAttachmentBatch (batchID: string) {
    const batch = attachmentBatches.get(batchID)
    return batch?.epoch === runtime.generation ? batch : undefined
  }
  function listAttachmentBatches () {
    return attachmentBatches.list()
  }
  async function runAttachmentBatch (batchID: string) {
    return attachmentBatches.run(batchID)
  }
  function cancelAttachmentBatch (batchID: string) {
    return attachmentBatches.cancel(batchID)
  }
  async function retryMessage (id: string, message: IMMessage) {
    const conversation = runtime.state.conversations.find(item => item.conversationID === id)
    if (!conversation || sending.has(message.clientMsgID))
      return
    const epoch = runtime.generation
    sending.add(message.clientMsgID)
    try {
      checkMessageProtection(id, message)
      if (beforeRetry)
        await beforeRetry(message)
      if (epoch !== runtime.generation)
        return
      checkMessageProtection(id, message)
      runtime.addMessages(id, [{ ...message, status: 1, uploadProgress: undefined }])
      if (runtime.state.status === offlineStatus && client.protectsLocalOutbox?.(conversation))
        await client.stageProtectedMessage?.(message, conversation)
      // Offline, it stays failed as it was, and is not handed to the SDK (`connectionWithin`).
      if (runtime.state.status === offlineStatus && !await connectionWithin(OFFLINE_SEND_WAIT))
        throw new ProductError('status.offline')
      if (epoch !== runtime.generation)
        return
      checkMessageProtection(id, message)
      const delivery = client.send(message, conversation)
      release(message.clientMsgID)
      const sent = await delivery
      if (epoch === runtime.generation)
        runtime.addMessages(id, [sent])
    } catch (error) {
      if (epoch === runtime.generation) {
        runtime.addMessages(id, [{ ...message, status: 3 }])
        runtime.reportSendError(error)
      }
    } finally {
      sending.delete(message.clientMsgID)
    }
  }

  return {
    refresh,
    openConversation,
    loadHistory,
    reportHistoryError,
    reportEarlierHistoryError,
    focusConversation,
    sendText,
    sendTextChecked,
    sendPreparedChecked,
    sendQuote,
    forwardMessage,
    revokeMessage,
    sealEncryptedEdit,
    openEncryptedEdit,
    applyEncryptedEdit,
    searchMessages,
    sendMedia,
    sendLocation,
    sendCard,
    sendAttachmentBatchChecked,
    createAttachmentBatch,
    getAttachmentBatch,
    listAttachmentBatches,
    runAttachmentBatch,
    cancelAttachmentBatch,
    restoreAttachmentBatches: attachmentBatches.restore,
    restoreHeldMessages,
    subscribeAttachmentBatches: attachmentBatches.subscribe,
    getAttachmentBatchesSnapshot: attachmentBatches.getSnapshot,
    ensureMessageLoaded,
    retryMessage,
    reset: () => {
      historyPending.clear()
      historyCursors.clear()
      sending.clear()
      held.clear()
      publishHeld()
      attachmentBatches.reset()
    },
  }
}
export type Messaging = ReturnType<typeof createMessaging>
