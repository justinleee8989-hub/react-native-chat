import React, { useCallback, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { Platform } from 'react-native'
import type { ChatProps, IMessage, MessageMenuItem } from '@kesha-antonov/react-native-chat'
import { useRouter } from 'expo-router'
import { calls, dismissError, forwardMessage, openConversation, reportError, retryMessage, serverSequencePage } from '@/features/im/application/store'
import { toMessage } from '@/features/im/domain/model'
import type { GroupMessageReadInfo, IMMessage } from '@/features/im/domain/types'
import { parseCallInvitation } from '../calls/invitation'
import { messageCallSignal, projectCallMessages } from '../calls/message-projection'
import { savedCopyOrigin } from '../domain/forward-origin'
import { parseGroupInvitation } from '../domain/group-invitation'
import { useT } from '../i18n'
import { isProductError } from '../shared/product-error'
import { showProductToast } from '../shared/ProductToast'
import { chatFileMenu, isUserCancel, runChatFileAction } from './chat-file'
import { resolveExtraSequence } from './extras'
import { MessageCustomContent } from './MessageCustomContent'
import { groupReadCount } from './presentation'
import { ProductBubble, ProductMessage } from './ProductMessage'

/** A message as the list gets it: the projected chat message plus its raw OpenIM message. */
type RowMessage = IMessage & { imRaw?: IMMessage, imReadCount?: number }
const rawOf = (message: IMessage) => (message as RowMessage).imRaw

const REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏']
const renderNothing = () => null
const renderBubble: NonNullable<ChatProps<IMessage>['renderBubble']> = props => <ProductBubble {...props} />

/**
 * The messages and everything a message row is rendered with, for the chat page's `Chat`.
 *
 * The chat page re-renders on any change in the IM store (focus marking the chat read, presence,
 * typing...), and the SDK re-renders every mounted row when one of these props changes identity:
 * rebuilt on each render they cost ~100ms per render in a long chat, several times while a chat
 * opened. So each keeps its identity until something every row shows changes, and what is per
 * message (raw OpenIM message, read count) travels on the message itself: when one message
 * changes, only its own row re-renders.
 */
export function useChatRows ({
  id,
  messageID,
  rawMessages,
  historyEnd,
  extras,
  readInfo,
  selfID,
  isGroup,
  rowWidth,
  lastOwnMessageID,
  requestCall,
  onRevoke,
  peerFriend,
}: {
  id: string
  /** A message being located, kept even when call projection would fold it away. */
  messageID?: string
  rawMessages: IMMessage[]
  /** The whole history is loaded: the oldest message is the conversation's first. */
  historyEnd?: boolean
  extras: { map: (message: IMessage) => IMessage, react: (message: IMessage, emoji: string) => void }
  readInfo?: Record<string, GroupMessageReadInfo>
  selfID: string
  isGroup: boolean
  rowWidth?: number
  lastOwnMessageID?: string
  requestCall: () => void
  onRevoke: (clientMsgID: string) => void
  /**
   * In a single chat, whether the peer is a friend: only friends message each other, so with one
   * who is not (any more) editing and revoking are not offered. Undefined while not known.
   */
  peerFriend?: boolean
}) {
  const tr = useT()
  const router = useRouter()

  // Typed as IMessage[] so `Chat` keeps IMessage as its message type.
  const extrasMap = extras.map
  // A call ended here shows as ended at once, not when the server's record of it arrives.
  const callOutcomes = useSyncExternalStore(calls.subscribe, () => calls.snapshot().outcomes)
  const messages = useMemo<IMessage[]>(() => {
    // A call keeps one row, keyed by its room, whichever of its messages the row shows: when the
    // call ends the server's record replaces the invitation under a new ID, and as a new row it
    // was laid out at an estimated height, then measured, and the list jumped. Under the same key
    // it keeps the row's height and the list stays put.
    const callRows = new Set<string>()
    return projectCallMessages(rawMessages, messageID ? [messageID] : [], callOutcomes).map((message): RowMessage => {
      const room = messageCallSignal(message)?.room
      const listKey = room && !callRows.has(room) ? `call:${room}` : undefined
      if (room)
        callRows.add(room)
      const mapped: RowMessage = {
        ...extrasMap(toMessage(message, tr, selfID)),
        ...(listKey ? { listKey } : {}),
        imRaw: message,
        imReadCount: groupReadCount(message, readInfo?.[message.clientMsgID]?.readCount),
      }
      if (
        (message.contentType === 108 && !!message.cardElem?.userID) ||
        (message.contentType === 109 &&
          message.locationElem &&
          Number.isFinite(message.locationElem.latitude) &&
          Math.abs(message.locationElem.latitude) <= 90 &&
          Number.isFinite(message.locationElem.longitude) &&
          Math.abs(message.locationElem.longitude) <= 180)
      )
        return { ...mapped, text: '' }
      return messageCallSignal(message) || parseCallInvitation(message.textElem?.content || '') || parseGroupInvitation(message.textElem?.content || '')
        ? { ...mapped, text: '' }
        : mapped
    })
  }, [rawMessages, messageID, callOutcomes, extrasMap, readInfo, tr, selfID])
  // The conversation's first message has its time over it (`ProductMessage`). Only that row
  // changes when the history's end comes.
  // Each row draws under itself what separates it from the newer message (its time, the space):
  // `imNewer` names that message, so a row whose newer neighbour is another one (a message that
  // came in between on reconnecting) or got its server time draws again. The list re-renders a row
  // for its neighbours only when they group or share a day differently, and the row went on
  // showing the time of the message that used to follow it.
  const rows = useMemo(() => messages.map((message, index) => {
    const newer = messages[index - 1]
    const imNewer = newer ? `${String(newer._id)}@${new Date(newer.createdAt).getTime()}` : undefined
    return historyEnd && index === messages.length - 1
      ? { ...message, imNewer, imHistoryStart: true }
      : { ...message, imNewer }
  }), [messages, historyEnd])

  const latestRequestCall = useRef(requestCall)
  useLayoutEffect(() => {
    latestRequestCall.current = requestCall
  })
  const callFromRow = useCallback(() => latestRequestCall.current(), [])

  // The readers page needs the message's server seq. A message just sent has none yet (it comes
  // with the next sync), and opening the page then failed with "消息尚未同步"; resolve it from
  // server history first, as editing and reactions already do.
  const openReaders = useCallback((message: IMessage) => {
    const raw = rawOf(message)
    if (!raw)
      return
    void (async () => {
      const seq = await resolveExtraSequence(raw, serverSequencePage(id))
      router.push({
        pathname: '/chats/readers/[id]',
        params: { id, messageID: String(message._id), seq: String(seq) },
      })
    })().catch(reportError)
  }, [id, router])

  const renderMessage = useCallback<NonNullable<ChatProps<IMessage>['renderMessage']>>(props => (
    <ProductMessage
      {...props}
      containerWidth={rowWidth}
      onRetry={message => {
        const raw = rawOf(message)
        if (raw)
          void retryMessage(id, raw).catch(reportError)
      }}
      readCount={(props.currentMessage as RowMessage).imReadCount}
      lastOwnID={lastOwnMessageID}
      group={isGroup}
      onReaders={openReaders}
    />
  ), [rowWidth, lastOwnMessageID, isGroup, openReaders, id])

  const renderCustomView = useCallback<NonNullable<ChatProps<IMessage>['renderCustomView']>>(({ currentMessage }) => (
    <MessageCustomContent
      self={selfID}
      message={currentMessage ? rawOf(currentMessage) : undefined}
      onCall={callFromRow}
      onError={reportError}
    />
  ), [selfID, callFromRow])

  // Only friends message each other: with one who is not (any more), editing, revoking, replying
  // and reacting are not offered; the server refuses them anyway (1303).
  const changeable = isGroup || peerFriend !== false
  const messageActions = useCallback((message: IMessage, defaults: MessageMenuItem[]) => {
    const raw = rawOf(message)
    if (!raw || raw.contentType >= 1000)
      return []
    const actions = defaults.filter(
      action =>
        ['copy', 'retry'].includes(action.key || '') ||
        (raw.status === 2 && action.key === 'forward') ||
        // A reply needs the composer, which a chat with someone who is not a friend does not have.
        (raw.status === 2 && changeable && action.key === 'reply') ||
        (raw.status === 2 &&
          raw.sendID === selfID &&
          changeable &&
          action.key === 'edit' &&
          // A reply edits its own text; the quoted message stays as it was.
          (raw.contentType === 114 || (raw.contentType === 101 &&
            !parseCallInvitation(raw.textElem?.content || '') &&
            !parseGroupInvitation(raw.textElem?.content || '') &&
            !messageCallSignal(raw))))
    )
    // A file is opened with a tap; saving it outside XIM is here, first (`chatFileMenu`).
    const file = raw.status === 2 && raw.encryptedAttachment?.kind === 'file' ? raw.encryptedAttachment : undefined
    if (file)
      actions.unshift(...chatFileMenu.map(action => ({
        key: `file.${action}`,
        label: tr(`file.${action}`),
        onPress: () => {
          void runChatFileAction(action, file).then(done => {
            if (done === 'saved' || done === 'revealed')
              showProductToast(tr(done === 'saved' ? 'file.saved' : 'file.revealed'))
          }, error => {
            if (!isUserCancel(error))
              reportError(error)
          })
        },
      })))
    // 收藏: a copy in the chat with oneself, saying whom it came from. Not offered there itself.
    const inSaved = !raw.groupID && raw.sendID === selfID && raw.recvID === selfID
    if (raw.status === 2 && !inSaved && !messageCallSignal(raw) && !parseCallInvitation(raw.textElem?.content || ''))
      actions.push({
        key: 'save',
        label: tr('message.save'),
        onPress: () => {
          // Said at once: sending the encrypted copy can take a while on a slow network.
          showProductToast(tr('message.saving'))
          void (async () => {
            const saved = await openConversation(selfID)
            await forwardMessage(saved, raw, id, savedCopyOrigin(raw))
            showProductToast(tr('message.saved'))
          })().catch(error => {
            // The copy is in 收藏夹, marked failed with its retry: said as that, once.
            if (isProductError(error) && error.key === 'forward.failed') {
              dismissError()
              showProductToast(tr('message.saveFailed'))
            } else {
              reportError(error)
            }
          })
        },
      })
    if (raw.sendID === selfID && raw.status === 2 && changeable)
      actions.push({
        key: 'revoke',
        label: tr('message.revoke'),
        destructive: true,
        onPress: () => onRevoke(raw.clientMsgID),
      })
    if (
      raw.groupID &&
      raw.sendID === selfID &&
      raw.status === 2 &&
      (raw.seq || 0) > 0
    )
      actions.push({
        key: 'readers',
        label: tr('message.readers'),
        onPress: () =>
          router.push({
            pathname: '/chats/readers/[id]',
            params: { id, messageID: raw.clientMsgID, seq: String(raw.seq) },
          }),
      })
    if (Platform.OS !== 'web' && raw.encryptedText && !raw.encryptedUnavailable && raw.status === 2 && raw.sendID !== selfID)
      actions.push({ key: 'report', label: tr('e2ee.report'), onPress: () => router.push({ pathname: '/chats/report/[id]', params: { id, messageID: raw.clientMsgID } }) })
    const order = ['retry', 'reply', 'copy', 'forward', 'save', 'edit', 'readers', 'revoke', 'report']
    return actions.sort((a, b) => order.indexOf(a.key || '') - order.indexOf(b.key || ''))
  }, [selfID, onRevoke, router, id, tr, changeable])

  const reactRow = extras.react
  const reactions = useMemo(() => ({
    // A reaction reaches the peer like a message: refused (1303) by one who is not a friend.
    isEnabled: changeable,
    emojis: REACTION_EMOJIS,
    onReactionPress: reactRow,
    renderExpandedPicker: null,
  }), [reactRow, changeable])

  return {
    messages: rows,
    renderMessage,
    renderBubble,
    renderCustomView,
    renderDay: renderNothing,
    renderChatEmpty: renderNothing,
    messageActions,
    reactions,
  }
}
