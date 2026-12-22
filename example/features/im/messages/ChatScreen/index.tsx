import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Platform, type TextInput, useWindowDimensions, View } from 'react-native'
import { Chat, ReplyMessage } from '@kesha-antonov/react-native-chat'
import { useRouter } from 'expo-router'
import { startWithDefaultAutoDelete } from '../../application/auto-delete'
import { offlineStatus } from '../../application/connection-status'
import { useLastSeen } from '../../application/last-seen'
import {
  cancelUpload,
  dismissError,
  reportError,
  retryMessage,
  revokeMessage,
  useOpenIM,
  useOpenIMSelector,
} from '../../application/store'
import LoginScreen from '../../auth/LoginScreen'
import { CallConfirm } from '../../calls/CallConfirm'
import { startConversationCall } from '../../calls/CallControls'
import { ConversationInfoPanel } from '../../conversations/ConversationSettingsScreen'
import { conversationAutoDelete, nothingSaidYet, unexpiredMessages } from '../../domain/auto-delete'
import { isSavedConversation, savedConversation } from '../../domain/saved-messages'
import type { IMMessage } from '../../domain/types'
import { useT } from '../../i18n'
import { traceChatEntryOnce } from '../../navigation/entry-performance'
import { startupDiagnostics } from '../../navigation/startup-diagnostics'
import { useChatEntryReady } from '../../navigation/useChatEntry'
import { useEncryptionReadiness } from '../../profile/encryption-readiness'
import { errorMessage } from '../../shared/error-message'
import { ProductError } from '../../shared/product-error'
import { ProductToast, showProductToast } from '../../shared/ProductToast'
import { Confirm } from '../../shared/shared'
import { useConnectionNotice } from '../../shared/useConnectionNotice'
import { useInFront } from '../../shared/useInFront'
import { useMinute } from '../../shared/useMinute'
import { useTask } from '../../shared/useTask'
import { usePhotoWallpaperRender } from '../../ui/ChatWallpaperView'
import { useProductLayout, useProductScheme } from '../../ui/preferences'
import { productChatLabels } from '../../ui/ProductChatLabels'
import { productChatIcons, useProductChatTheme } from '../../ui/ProductChatTheme'
import { useProductTheme } from '../../ui/theme'
import { productMetrics } from '../../ui/tokens'
import { useComposerEnhancements } from '../ComposerEnhancements'
import { FileExportNotice } from '../file-export-notice'
import ForwardPicker from '../ForwardPicker'
import { MentionPicker } from '../MentionPicker'
import { lastSeenText } from '../presentation'
import { ProductChatHeader } from '../ProductChatHeader'
import { ProductTyping } from '../ProductMotion'
import { useChatRows } from '../useChatRows'
import { accessRefusal, useConversationAccess } from '../useConversationAccess'
import { useKeepChatAtEnd } from '../useKeepChatAtEnd'
import { useMessageExtras } from '../useMessageExtras'
import { useMessageListLayout } from '../useMessageListLayout'
import { useMessageLocation } from '../useMessageLocation'
import { chatAttachments } from './attachments'
import { ChatNotices } from './ChatNotices'
import { chatHistoryProps } from './history'
import { chatStoreError, renderChatInputToolbar } from './inputToolbar'
import { MissingConversation } from './MissingConversation'
import { SavedHint } from './SavedHint'
import { styles } from './styles'
import { useChatSend } from './useChatSend'
import { useFocusedConversation } from './useFocusedConversation'
import { useGroupReadCount } from './useGroupReadCount'
import { useOpeningTransition } from './useOpeningTransition'
import { reportVoiceRecordingError } from './voice-errors'

export default function ChatScreen ({ id, messageID }: { id: string, messageID?: string }) {
  const { session } = useOpenIM('session')
  if (!session)
    return <LoginScreen />
  return (
    <SessionChat key={`${session.userID}:${session.imToken}:${id}`} id={id} messageID={messageID} />
  )
}

const EMPTY_MESSAGES: IMMessage[] = []
// The narrowest window that shows the chat's info beside the chat: the rail, the chat list and the
// panel take 772px, and the chat keeps about 400.
const INFO_BESIDE_MIN_WIDTH = 1180

function SessionChat ({ id, messageID }: { id: string, messageID?: string }) {
  const tr = useT()
  // Kept while the language is the same: a new set each render re-rendered every message row (the
  // labels build the rows' long-press menu).
  const labels = useMemo(() => productChatLabels(tr), [tr])
  // This chat's part of the store only: a message or a read count in another chat re-renders nothing here.
  const state = useOpenIMSelector(all => ({
    config: all.config,
    error: all.error,
    session: all.session,
    status: all.status,
    conversation: all.conversations.find(item => item.conversationID === id),
    messages: all.messages[id],
    historyEnd: all.historyEnd[id],
    historyLoading: all.historyLoading?.[id],
    historyPaging: all.historyPaging?.[id],
    messageReadInfo: all.messageReadInfo[id],
    savedReadInfo: all.savedReadInfo?.[id],
    readersChanged: all.readersChanged?.[id],
  }), [id])
  // What failed in this chat is said here only: leaving it (or switching to another on PC) clears it.
  useEffect(() => dismissError, [id])
  const entryAccount = `${state.session?.userID}:${state.session?.imToken}`
  const { chatRef, locating, isLocatingMessage, requestLocation } = useMessageLocation(id, messageID)
  const messageListLayout = useMessageListLayout()

  const router = useRouter()
  const [forward, setForward] = useState<IMMessage>()
  const [reply, setReply] = useState<ReplyMessage | null>(null)
  const [revoke, setRevoke] = useState<string>()
  const [callAsked, setCallAsked] = useState(false)
  // The composer's field: 回复 brings the keyboard up for the answer, and the emoji panel's keyboard
  // button brings it back.
  const composerRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const [readerRefreshToken, setReaderRefreshToken] = useState(0)
  const task = useTask()
  const theme = useProductChatTheme()
  const scheme = useProductScheme()
  const { desktop } = useProductLayout()
  // On a desktop (the web and Mac apps) wide enough to keep the chat readable beside it, the chat's
  // info opens in a panel beside the chat, which stays in view; elsewhere it is a page of its own.
  const { width } = useWindowDimensions()
  const desktopWeb = desktop && Platform.OS === 'web'
  const infoBeside = desktopWeb && width >= INFO_BESIDE_MIN_WIDTH
  const [infoOpen, setInfoOpen] = useState(false)
  const productTheme = useProductTheme()
  const background = theme.colors.background
  const renderWallpaper = usePhotoWallpaperRender()
  const sessionID = state.session?.userID
  const conversation = savedConversation(state.conversation, sessionID, tr)
  const saved = !!conversation && isSavedConversation(conversation, sessionID)
  const access = useConversationAccess(conversation, state.session?.userID || '')
  const encryption = useEncryptionReadiness()
  // Past the conversation's auto-delete time a message is hidden, until the server removes it.
  const autoDelete = conversationAutoDelete(conversation)
  const now = useMinute(autoDelete > 0)
  const allMessages = state.messages || EMPTY_MESSAGES
  const rawMessages = useMemo(() => unexpiredMessages(allMessages, autoDelete, now), [allMessages, autoDelete, now])
  // Its history has been read (`historyEnd` set; a trimmed cache keeps it, at false). Messages alone
  // are not it: received while the chat was closed, they were all it had. It opened on them drawn
  // at the top, and its history came in above them a moment later (iPhone, 2026-12-11).
  const onEntryReady = useChatEntryReady(
    entryAccount,
    id,
    state.historyEnd !== undefined
  )
  useKeepChatAtEnd(messageListLayout.messagesContainerRef, !messageID)
  const onLayoutReady = messageListLayout.onReady
  const onListReady = useCallback(() => {
    onEntryReady()
    onLayoutReady()
  }, [onEntryReady, onLayoutReady])
  useGroupReadCount({
    id,
    conversation,
    session: state.session,
    chatURL: state.config.chat,
    rawMessages,
    readInfo: state.messageReadInfo,
    refreshToken: readerRefreshToken + (state.readersChanged || 0),
  })
  // Move the status slot when the optimistic row appears, not again on its acknowledgement.
  const lastOwnMessageID = rawMessages.find(
    message => message.sendID === sessionID &&
      (message.status === 1 || message.status === 2) && message.contentType < 1000
  )?.clientMsgID
  const extras = useMessageExtras(id, rawMessages)
  // Saving an edit seals and stores it, which takes a while on a slow network: the composer says so.
  const [savingEdit, setSavingEdit] = useState(false)
  const extrasEdit = extras.edit
  const saveEdit = useCallback(async (message: Parameters<typeof extrasEdit>[0], text: string) => {
    setSavingEdit(true)
    try {
      return await extrasEdit(message, text)
    } finally {
      setSavingEdit(false)
    }
  }, [extrasEdit])
  const startupTestID = useOpeningTransition(entryAccount, id, messageListLayout.onTransitionEnd)
  const latestIncoming = useMemo(() => {
    let latest: IMMessage | undefined
    for (const message of rawMessages)
      if (message.sendID !== sessionID && (!latest || (message.sendTime || message.createTime || 0) > (latest.sendTime || latest.createTime || 0)))
        latest = message
    return latest && { id: latest.clientMsgID, from: latest.sendID || '' }
  }, [rawMessages, sessionID])
  const composer = useComposerEnhancements({
    latestIncoming,
    userID: state.session?.userID || '',
    conversation: conversation || {
      conversationID: id,
      conversationType: 1,
      showName: '',
      unreadCount: 0,
    },
  })
  const [mentionOpen, setMentionOpen] = useState(false)
  const activeReply = useRef(reply)
  useLayoutEffect(() => {
    activeReply.current = reply
  }, [reply])
  const batchSession = useRef(state.session)
  useLayoutEffect(() => {
    batchSession.current = state.session
    return () => {
      batchSession.current = undefined
    }
  }, [state.session])
  const askReadersAgain = useCallback(() => setReaderRefreshToken(value => value + 1), [])
  useFocusedConversation({ id, session: state.session, available: !!conversation, status: state.status, onForeground: askReadersAgain })
  // A page opened over this chat shows its own toasts.
  const front = useInFront()
  // On PC the chat list stands beside the chat and says it.
  const notice = useConnectionNotice(state.status, front && !desktop)
  // The first message of a new one-to-one chat starts it with the user's default auto-delete time;
  // notices such as 已添加为好友 do not make it old.
  const session = state.session
  const chatURL = state.config.chat
  const fresh = !!conversation && !conversation.groupID && !saved && !autoDelete && nothingSaidYet(conversation.latestMsg, allMessages)
  const onFirstSend = useMemo(() => fresh && session
    ? () => {
      void startWithDefaultAutoDelete(session, chatURL, { conversationID: id })
    }
    : undefined, [fresh, session, chatURL, id])
  const onSend = useChatSend({ id, composer, accessNotice: access.notice, accessError: access.error, setReply, onFirstSend })
  // One call at a time (a second tap while it starts is ignored). One that cannot start is said in a
  // passing toast: a notice pinned above the chat would stay there long after the user moved on.
  const requestCall = () => {
    void task.run(async () => {
      try {
        if (access.notice || access.error)
          throw accessRefusal(access.notice, access.error, state.status === offlineStatus)
        if (!conversation)
          throw new ProductError('chat.unavailable')
        await startConversationCall(conversation, id)
      } catch (error) {
        showProductToast(errorMessage(error, tr))
      }
    })
  }
  // The header's phone and a call's line in the chat ask first (`CallConfirm`).
  const askCall = useCallback(() => setCallAsked(true), [])

  // 在线 or when the other user was last online, as far as they let this user see.
  const seen = useLastSeen(conversation && !conversation.groupID && !saved ? conversation.userID : undefined)

  // The counts the chat server gave this run, else those kept from the last (offline, a restart).
  const shownReadInfo = useMemo(
    () => state.savedReadInfo ? { ...state.savedReadInfo, ...state.messageReadInfo } : state.messageReadInfo,
    [state.messageReadInfo, state.savedReadInfo]
  )
  // Everything the message rows render with, kept still across this page's frequent re-renders.
  const rows = useChatRows({
    id,
    messageID,
    rawMessages,
    historyEnd: state.historyEnd,
    extras,
    readInfo: shownReadInfo,
    selfID: state.session?.userID || '',
    isGroup: !!conversation?.groupID,
    rowWidth: messageListLayout.width,
    lastOwnMessageID,
    requestCall: askCall,
    onRevoke: setRevoke,
  })
  // The menu and this dialog are windows of their own and took the keyboard away; the composer
  // kept its focus, and showed a cursor with no keyboard. Without one it lets the focus go too.
  const closeRevoke = () => {
    setRevoke(undefined)
    if (!Keyboard.isVisible())
      composerRef.current?.blur()
  }

  if (!state.session)
    return <LoginScreen />
  if (!conversation)
    return <MissingConversation />
  const page = (
    <View
      testID={startupTestID}
      style={[styles.container, { backgroundColor: background }]}
      onLayout={() => {
        traceChatEntryOnce(entryAccount, id, 'page-layout')
        startupDiagnostics.chat(entryAccount, id, 'chat-layout')
      }}
    >
      <ProductChatHeader
        conversation={conversation}
        memberCount={access.count}
        notice={notice}
        presence={seen ? lastSeenText(seen, tr) : seen === null ? ' ' : undefined}
        online={!!seen?.online}
        typing={
          composer.typingUsers.length
            ? conversation.groupID
              ? tr('typing.someoneDots', { name: composer.typingUsers[0].name })
              : tr('typing.peerDots')
            : ''
        }
        onCall={saved ? undefined : askCall}
        onMore={() => {
          if (infoBeside)
            setInfoOpen(open => !open)
          else
            router.push(`/chats/conversation/${encodeURIComponent(id)}`)
        }}
      />
      {!!conversation.groupID && mentionOpen && (
        <MentionPicker
          groupID={conversation.groupID}
          onClose={() => setMentionOpen(false)}
          onSelect={member => {
            composer.selectMention(member)
            composer.onDraftChange(`${composer.text.replace(/@$/, '')}@${member.nickname} `)
          }}
        />
      )}
      {callAsked && <CallConfirm name={conversation.showName} onCall={requestCall} onClose={() => setCallAsked(false)} />}
      {forward && <ForwardPicker sourceConversationID={id} message={forward} onClose={() => setForward(undefined)} />}
      {revoke && (
        <Confirm
          error={task.error}
          title={tr('revoke.confirmTitle')}
          confirmLabel={tr('message.revoke')}
          danger
          message={tr('revoke.hint')}
          busy={task.busy}
          onCancel={() => closeRevoke()}
          onConfirm={() => {
            void task.run(async () => {
              await revokeMessage(id, revoke)
              if (batchSession.current === state.session)
                closeRevoke()
            })
          }}
        />
      )}
      {saved && <SavedHint />}
      <View style={styles.body}>
        <View style={styles.notices} pointerEvents='box-none'>
          <ChatNotices
            conversationID={id}
            accessError={errorMessage(access.error, tr)}
            onRetryAccess={() => {
              void access.refresh()
            }}
            taskError={task.error}
            draftError={!!composer.draftError}
            onRetryDraft={composer.retryDraft}
            storeError={errorMessage(chatStoreError(state.error, encryption === 'setup'), tr)}
            locating={locating}
          />
        </View>
        <Chat
          deferMessageListMount={false}
          messagesContainerStyle={
            desktop ? { maxWidth: productMetrics.chatWidth, width: '100%', alignSelf: 'center' } : undefined
          }
          colorScheme={scheme}
          theme={theme}
          darkTheme={theme}
          renderWallpaper={renderWallpaper}
          icons={productChatIcons}
          labels={labels}
          renderChatEmpty={rows.renderChatEmpty}
          renderDay={rows.renderDay}
          renderBubble={rows.renderBubble}
          renderMessage={rows.renderMessage}
          renderInputToolbar={renderChatInputToolbar({ savingEdit, accessNotice: access.notice, encryptionOff: encryption === 'setup', onSetUpEncryption: () => router.push('/chats/encryption'), selfID: sessionID, theme, tr })}
          {...chatHistoryProps({
            tr,
            id,
            available: rawMessages.length > 0 && !state.historyEnd,
            loading: !!state.historyLoading,
            paging: !!state.historyPaging,
          })}
          onPressAvatar={user => router.push(`/chats/people/${encodeURIComponent(user._id)}`)}
          messagesContainerRef={messageListLayout.messagesContainerRef}
          listProps={{
            onLayout: event => {
              traceChatEntryOnce(entryAccount, id, 'list-layout')
              messageListLayout.onLayout(event)
            },
            onReady: onListReady,
            onScrollBeginDrag: messageListLayout.onScrollBeginDrag,
            drawDistance: messageListLayout.drawDistance,
            // History prepends and measured row corrections must preserve the visible anchor
            // immediately; animating their positions creates gaps during native flings.
            itemLayoutAnimation: undefined,
            onStartReachedThreshold: 1,
            // What a row not yet built counts as. Most rows are 42-60 tall (a bubble in a run, one
            // with its sender's name), about 50 on average; at the library's 64, the rows above the
            // screen came out ~14 too tall each, and building them after the page opened (its buffer,
            // `useMessageListLayout`) took ~400 back off the scroll position: on the iPhone the chat
            // showed older messages for a frame and jumped back (2026-12-12).
            estimatedItemSize: 50,
            showsVerticalScrollIndicator: false,
            contentContainerStyle: { paddingTop: desktop ? 16 : 8, paddingBottom: desktop ? 18 : 12 },
          }}
          chatRef={chatRef}
          // Kept off its end while a quoted or found message's history loads (`useMessageLocation`).
          isLocatingMessage={isLocatingMessage}
          mediaPlayback={{ isNowPlayingBarEnabled: false, isAutoPlayNextEnabled: false }}
          locale={tr.locale}
          text={composer.text}
          onDraftChange={value => {
            const newlyTypedAt = value !== composer.text && /(^|\s)@$/.test(value)
            composer.onDraftChange(value)
            if (conversation.groupID && newlyTypedAt)
              setMentionOpen(true)
          }}
          textInputProps={{
            ref: composerRef,
            // Android starts the field at one line. iOS takes it as a limit (one line tall, the rest
            // scrolled inside): there the field grows with its text, up to the composer's max.
            ...(Platform.OS === 'android' ? { numberOfLines: 1 } : null),
            placeholder: tr('composer.placeholder'),
            onFocus: composer.onFocus,
            onBlur: composer.onBlur,
          }}
          isTyping={composer.typingUsers.length > 0}
          renderTypingIndicator={() => (
            <ProductTyping group={!!conversation.groupID} user={composer.typingUsers[0]} />
          )}
          messages={rows.messages}
          renderCustomView={rows.renderCustomView}
          onSend={onSend}
          onEditMessage={saveEdit}
          reactions={rows.reactions}
          user={{ _id: state.session.userID }}
          isGroupChat={!!conversation.groupID}
          reply={{
            onPress: source => requestLocation(String(source._id)),
            message: reply,
            onReply: message => {
              setReply(message)
              composerRef.current?.focus()
            },
            onClear: () => setReply(null),
          }}
          attachments={chatAttachments({
            id,
            group: !!conversation.groupID,
            activeReply,
            batchSession,
            session: state.session,
            setReply,
            onMention: () => setMentionOpen(true),
          })}
          audioRecording={{
            isViewOnceEnabled: false,
            onError: reportVoiceRecordingError,
            onTooShort: () => reportError(new ProductError('recording.tooShort')),
            onPermissionDenied: () => reportError(new ProductError('recording.allowMic')),
          }}
          videoRecording={false}
          onForwardMessage={message =>
            setForward(rawMessages.find(item => item.clientMsgID === message._id))
          }
          mediaTransfer={{
            onCancel: message => {
              const raw = rawMessages.find(item => item.clientMsgID === message._id)
              if (raw)
                cancelUpload(id, raw)
            },
          }}
          onRetryMessage={message => {
            const raw = rawMessages.find(item => item.clientMsgID === message._id)
            if (raw)
              void retryMessage(id, raw).catch(reportError)
          }}
          messageActions={rows.messageActions}
        />
      </View>
      {/* Last, so it draws over the chat. Only while in front, as the chat list does. */}
      {front && <FileExportNotice />}
      {front && <ProductToast />}
    </View>
  )
  if (!desktopWeb)
    return page
  // Always in this row on a desktop, so opening the panel (or the window narrowing) does not mount
  // the chat again.
  return (
    <View style={styles.withInfo}>
      {page}
      {infoBeside && infoOpen && (
        <View style={[styles.info, { borderColor: productTheme.line }]}>
          <ConversationInfoPanel id={id} onClose={() => setInfoOpen(false)} />
        </View>
      )}
    </View>
  )
}
