import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, Platform, Pressable, Text, View } from 'react-native'
import { ChatList, type ChatListItem } from '@kesha-antonov/react-native-chat'
import { type Href, useFocusEffect, usePathname, useRouter } from 'expo-router'
import { SafeAreaView } from 'react-native-safe-area-context'
import { subscribeForeground } from '../application/foreground'
import {
  refresh,
  prefetchConversationHistory,
  reportError,
  retryAttachmentRestore,
  useOpenIM,
  setPinned,
  setMuted,
  removeConversations,
  setArchived,
} from '../application/store'
import { parseCallInvitation } from '../calls/invitation'
import { toChat } from '../domain/model'
import { useT } from '../i18n'
import { useDesktopNavigation, useMasterNavigation } from '../navigation/DesktopNavigation'
import { useInDetailPane } from '../navigation/detail-pane'
import { traceChatEntry } from '../navigation/entry-performance'
import { startupDiagnostics } from '../navigation/startup-diagnostics'
import { sessionKey, useStartupReadiness } from '../navigation/StartupReadiness'
import { useChatEntry } from '../navigation/useChatEntry'
import { diagnosticsEnabled } from '../shared/diagnostics'
import { errorMessage } from '../shared/error-message'
import { ProductToast } from '../shared/ProductToast'
import { Confirm } from '../shared/shared'
import { useConnectionNotice } from '../shared/useConnectionNotice'
import { useInFront } from '../shared/useInFront'
import { useTask } from '../shared/useTask'
import { useProductLayout, useProductScheme } from '../ui/preferences'
import { ProductHeader, ProductSearch, ProductSheet } from '../ui/primitives'
import { useProductChatTheme } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductEmpty } from '../ui/ProductPage'
import { ProductIconButton } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { isChatRouteActive } from './chat-route'
import { ChatRowSwipeContext, useChatRowSwipeGroup } from './chat-row-swipe'
import { ProductArchiveRow } from './ProductArchiveRow'
import { ProductChatRow } from './ProductChatRow'

const SAFETY_REFRESH_MS = 30000
/** Longer than a chat can take to open (`HISTORY_WAIT` and the entry's own 1.5 s). */
const OPENING_MARK_MS = 3000

export default function ChatListScreen ({
  archived = false,
  autoRefresh = true,
}: {
  archived?: boolean
  autoRefresh?: boolean
}) {
  const { session } = useOpenIM('session')
  return session ? (
    <SessionChatList
      key={`${session.userID}:${session.imToken}`}
      archived={archived}
      autoRefresh={autoRefresh}
    />
  ) : null
}
function SessionChatList ({ archived, autoRefresh }: { archived: boolean, autoRefresh: boolean }) {
  const tr = useT()
  const router = useRouter()
  const openMaster = useMasterNavigation()
  const navigation = useDesktopNavigation()
  const open = archived ? (href: Href) => router.push(href) : openMaster
  const pathname = usePathname()
  const task = useTask()
  const state = useOpenIM('attachmentsUnrestored', 'busy', 'conversations', 'conversationsLoaded', 'error', 'heldMessages', 'mentioned', 'messages', 'offline', 'session', 'status', 'syncError')
  const chatEntry = useChatEntry(
    `${state.session?.userID}:${state.session?.imToken}`,
    open,
    id => !!state.messages[id]?.length,
    state.conversations.find(item => state.messages[item.conversationID]?.length)?.conversationID
  )
  const t = useProductTheme()
  const theme = useProductChatTheme()
  const scheme = useProductScheme()
  const { desktop } = useProductLayout()
  const inDetailPane = useInDetailPane()
  const { markReady } = useStartupReadiness()
  const [pullRefreshing, setPullRefreshing] = useState(false)
  const [query, setQuery] = useState('')
  const [menu, setMenu] = useState<ChatListItem>()
  const [creating, setCreating] = useState(false)
  const [selected, setSelected] = useState<string[] | null>(null)
  const [deleting, setDeleting] = useState<string[]>([])
  const swipeGroup = useChatRowSwipeGroup()
  // The chat just tapped stays marked until its page opens: a chat not prepared yet opens only
  // once its page has laid out off-screen (`useChatEntry`, up to about a second), and the row went
  // back to white between the press and the open, then grey again, a double flash. It is the
  // chat tapped on this route only: once the route changes, the open chat marks itself.
  const [opening, setOpening] = useState<{ id: string, from: string }>()
  const openingTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(openingTimer.current), [])
  // Gone once the route has changed, so coming back within the time below leaves no mark.
  if (opening && opening.from !== pathname)
    setOpening(undefined)
  const openingID = opening?.id
  const refreshing = useRef(false)
  // A chat opened over this list shows its own toasts.
  const front = useInFront()
  const notice = useConnectionNotice(state.status, front)
  useFocusEffect(
    useCallback(() => {
      if (!state.session || !autoRefresh)
        return
      let focused = true
      const sync = async () => {
        if (!focused || refreshing.current || state.busy)
          return
        refreshing.current = true
        try {
          await refresh()
        } catch {
          // Said by the refresh itself (sync.chatsFailed, with how to retry): the failure it throws
          // would put a vaguer wording over it.
        } finally {
          refreshing.current = false
        }
      }
      void sync()
      // New messages and syncs refresh the list themselves (the SDK's events); this catches what they
      // missed, and coming back to the app catches up at once. Every 5s it re-fetched every chat's
      // edits, on a list that rarely changed.
      const timer = setInterval(() => {
        void sync()
      }, SAFETY_REFRESH_MS)
      const unsubscribe = subscribeForeground(() => {
        void sync()
      })
      return () => {
        focused = false
        clearInterval(timer)
        unsubscribe()
      }
    }, [state.session, state.busy, autoRefresh])
  )
  // A chat's row keeps its object while its conversation does (the store keeps unchanged ones), so
  // the list redraws only the rows that changed, not every row on every update.
  const rowCache = useRef(new WeakMap<object, { tr: unknown, userID?: string, held?: object, chat: ReturnType<typeof toChat> }>())
  const userID = state.session?.userID
  const chats = useMemo(() => state.conversations.map(conversation => {
    const held = state.heldMessages?.[conversation.conversationID]
    const cached = rowCache.current.get(conversation)
    if (cached && cached.tr === tr && cached.userID === userID && cached.held === held)
      return cached.chat
    const chat = toChat(conversation, tr, userID, held)
    if (chat.lastMessage && parseCallInvitation(chat.lastMessage.text))
      chat.lastMessage = { ...chat.lastMessage, text: tr('chats.callInvitation') }
    rowCache.current.set(conversation, { tr, userID, held, chat })
    return chat
  }), [state.conversations, state.heldMessages, tr, userID])
  const shown = useMemo(() => chats.filter(
    chat =>
      !!chat.isArchived === archived &&
      (!query.trim() || `${chat.title} ${chat.lastMessage?.text || ''} ${(state.messages[String(chat.id)] || []).map(message => message.projection?.text ?? message.textElem?.content ?? message.atTextElem?.text ?? message.quoteElem?.text ?? '').join(' ')}`
        .toLowerCase()
        .includes(query.trim().toLowerCase()))
  ), [chats, archived, query, state.messages])
  // The chat at the top of the list, read ahead a moment after the list shows, so it is the one laid
  // out off-screen (`useChatEntry`) and opens at once: after a cold start no chat had history in
  // memory, none was laid out, and the first one opened waited about 0.3s (Xiaomi, 2026-12-12).
  const topChat = !archived && !query.trim() && state.conversationsLoaded ? shown[0]?.id : undefined
  const topRead = topChat !== undefined && !!state.messages[String(topChat)]?.length
  useEffect(() => {
    if (topChat === undefined || topRead)
      return
    const timer = setTimeout(() => {
      void prefetchConversationHistory(String(topChat))
    }, 1000)
    return () => clearTimeout(timer)
  }, [topChat, topRead])
  if (!state.session)
    return null
  // Offline with nothing cached: say so instead of a skeleton that would never resolve.
  const offlineEmpty = !state.conversationsLoaded && !!state.offline
  // The page's own failures and its background ones (`syncError`) are both said here.
  const failure = state.error || state.syncError
  const initialLoading = !state.conversationsLoaded && !chats.length && !failure && !state.offline
  const startupEligible = !archived && !query.trim() && !selected && !!state.conversationsLoaded
    && shown.length > 0 && !failure && !state.offline
  const homeLaidOut = () => {
    if (!archived)
      startupDiagnostics.homeLayout(sessionKey(state.session), startupEligible)
    if (!archived && !initialLoading && state.session)
      markReady(state.session)
  }
  const archivedChats = chats.filter(chat => chat.isArchived)
  // 已归档 goes back to the list it was opened from. Replacing it with /(tabs)/chats (or pushing
  // that) put a second chat list over the first, which stayed mounted under it for the rest of the
  // run: about 900 views and 45 MB more for every chat opened after (Xiaomi, 2026-12-13). The web
  // still replaces, as it always did: the change was measured and checked on the phones only.
  const leaveArchive = () => {
    if (Platform.OS !== 'web' && router.canGoBack())
      router.back()
    else
      router.replace('/(tabs)/chats')
  }
  const picked = chats.filter(chat => selected?.includes(String(chat.id)))
  // The menu closes on the tap, as the row moves (archive, pin, mute) once the server agrees; it
  // waited for the server before and stayed up about 0.6 s. A failure shows below the list.
  const run = (action: () => Promise<unknown>) => {
    setMenu(undefined)
    void task.run(async current => {
      await action()
      if (current())
        setSelected(null)
    })
  }
  const toggle = (id: string) =>
    setSelected(items =>
      items?.includes(id) ? items.filter(item => item !== id) : [...(items || []), id]
    )
  const actionItems = (items: ChatListItem[]) => {
    const ids = items.map(item => String(item.id))
    const pinned = items.length > 0 && items.every(item => item.isPinned)
    const muted = items.length > 0 && items.every(item => item.isMuted)
    return [
      {
        icon: 'pin' as const,
        title: pinned ? tr('chats.unpin') : tr('chats.pin'),
        press: () => run(() => setPinned(ids, !pinned)),
      },
      {
        icon: 'bellOff' as const,
        title: muted ? tr('chats.unmute') : tr('chats.mute'),
        press: () => run(() => setMuted(ids, !muted)),
      },
      {
        icon: 'archive' as const,
        title: archived ? tr('chats.unarchive') : tr('chats.archive'),
        press: () => run(() => setArchived(ids, !archived)),
      },
      {
        icon: 'trash' as const,
        title: tr('chatInfo.deleteChat'),
        press: () => {
          setMenu(undefined)
          setDeleting(ids)
        },
      },
    ]
  }
  // 已归档 on a desktop opens in the detail pane: the pane's grey, as `ProductPage` there.
  const background = inDetailPane ? t.bg : t.page
  return (
    // A touch anywhere on the page closes a chat row left open by a swipe, but in that row.
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: background }} onTouchStart={swipeGroup.touchStart}>
      <View
        testID={diagnosticsEnabled && startupEligible ? 'xim-startup-list' : undefined}
        style={{
          flex: 1,
          width: '100%',
          alignSelf: 'center',
          maxWidth: desktop && archived ? 680 : undefined,
        }}
      >
        {selected ? (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              height: 52,
              paddingHorizontal: 16,
            }}
          >
            <Pressable onPress={() => setSelected(null)}>
              <Text style={{ color: t.accent }}>{tr('common.cancel')}</Text>
            </Pressable>
            <Text style={{ color: t.text }}>{tr('chats.selectedCount', { count: picked.length })}</Text>
            <Pressable
              onPress={() =>
                setSelected(
                  picked.length === shown.length ? [] : shown.map(chat => String(chat.id))
                )
              }
            >
              <Text style={{ color: t.accent }}>
                {picked.length === shown.length ? tr('chats.selectNone') : tr('chats.selectAll')}
              </Text>
            </Pressable>
          </View>
        ) : (
          <ProductHeader
            detail={archived}
            // The connection, when it is worth saying, in place of 消息 (and under 已归档): the bar it
            // was before pushed the list down while connecting and back up once connected.
            title={archived ? tr('chats.archived') : notice || tr('tab.chats')}
            subtitle={archived ? notice : undefined}
            live={Platform.OS === 'web'}
            large={!archived}
            backgroundColor={background}
            onBack={
              archived && navigation?.canGoBackInSection !== false
                ? leaveArchive
                : undefined
            }
            right={
              !archived && (
                <ProductIconButton name='compose' label={tr('chats.new')} onPress={() => setCreating(true)} />
              )
            }
          />
        )}
        {!selected && !archived && (
          <ProductSearch side placeholder={tr('chats.search')} value={query} onChangeText={setQuery} />
        )}
        {!!query.trim() && (
          <Text style={{ color: t.text3, fontSize: 12, paddingHorizontal: 20, paddingBottom: 8 }}>
            {tr('chats.searchHint')}
          </Text>
        )}
        {!archived && !query.trim() && !selected && archivedChats.length > 0 && (
          <ProductArchiveRow
            active={pathname === '/chats/archived'}
            chats={archivedChats}
            onPress={() => open('/chats/archived')}
          />
        )}
        <ChatRowSwipeContext value={swipeGroup}>
          <ChatList
            chats={shown}
            colorScheme={scheme}
            theme={theme}
            darkTheme={theme}
            user={{ _id: state.session.userID }}
            locale={tr.locale}
            labels={{ chatListArchived: tr('chats.archived') }}
            isHeaderVisible={false}
            isArchiveOpen={archived}
            isLoading={initialLoading}
            onArchiveOpenChange={expanded => {
              if (expanded)
                open('/chats/archived' as Href)
              else if (archived)
                leaveArchive()
            }}
            renderChat={({ chat, isLast }) => (
              <ProductChatRow
                testID={diagnosticsEnabled && startupEligible && shown[0]?.id === chat.id ? 'xim-startup-first-chat' : undefined}
                // The list's own order (pinned first, then newest), not `shown`'s: a chat just added
                // is at the end of `shown` and was drawn as the last row, without its line.
                last={isLast}
                archived={archived}
                user={{ _id: state.session!.userID }}
                offline={state.offline}
                mentioned={state.mentioned?.[String(chat.id)]}
                onArchive={() => run(() => setArchived([String(chat.id)], !archived))}
                onDelete={() => setDeleting([String(chat.id)])}
                chat={chat}
                selecting={!!selected}
                selected={!!selected?.includes(String(chat.id))}
                active={isChatRouteActive(pathname, String(chat.id)) || openingID === String(chat.id)}
                onPressIn={() => {
                  if (!selected) {
                    traceChatEntry(`${state.session?.userID}:${state.session?.imToken}`, String(chat.id), 'press-in')
                    if (!state.messages[String(chat.id)]?.length)
                      void prefetchConversationHistory(String(chat.id))
                    chatEntry.prepare(String(chat.id))
                  }
                }}
                onPress={() => {
                  if (selected) {
                    toggle(String(chat.id))
                    return
                  }
                  if (!archived)
                    startupDiagnostics.press(sessionKey(state.session), String(chat.id), startupEligible)
                  // The search field lets go: on iOS it took focus back, keyboard and all, when the
                  // list showed again after the chat. What was typed stays.
                  if (Keyboard.isVisible())
                    Keyboard.dismiss()
                  setOpening({ id: String(chat.id), from: pathname })
                  clearTimeout(openingTimer.current)
                  // If the page never opens (it failed, and says so), the mark goes.
                  openingTimer.current = setTimeout(() => setOpening(undefined), OPENING_MARK_MS)
                  chatEntry.open(String(chat.id))
                }}
                onMenu={() => (selected ? toggle(String(chat.id)) : setMenu(chat))}
              />
            )}
            renderEmpty={() => <View onLayout={homeLaidOut}>{!state.conversationsLoaded && !!failure ? (
              <View style={{ padding: 24, alignItems: 'center' }}>
                <Text style={{ color: t.text2 }}>{tr('chats.loadFailed')}</Text>
                <Pressable accessibilityRole='button' accessibilityLabel={tr('chats.reload')} disabled={state.busy} onPress={() => {
                  void refresh().catch(reportError)
                }} style={{ padding: 16 }}
                >
                  <Text style={{ color: t.accent }}>{tr('common.reload')}</Text>
                </Pressable>
              </View>
            ) : offlineEmpty && !query ? (
              <ProductEmpty title={tr('status.offline')} subtitle={tr('chats.reconnectHint')} />
            ) : (
              <ProductEmpty
                title={query ? tr('chats.noMatch') : archived ? tr('chats.noArchived') : tr('chats.none')}
                subtitle={query ? undefined : archived ? tr('chats.archiveHint') : tr('chats.startHint')}
              />
            )}</View>}
            listProps={{
              // An open swipe row closes as the list moves.
              onScrollBeginDrag: () => swipeGroup.close(),
              onContentSizeChange: (_width, height) => {
                if (height > 0)
                  homeLaidOut()
              },
              refreshing: pullRefreshing,
              onRefresh: () => {
                setPullRefreshing(true)
                void refresh().catch(reportError).finally(() => setPullRefreshing(false))
              },
            }}
          />
        </ChatRowSwipeContext>
        {selected && (
          <View
            style={{
              flexDirection: 'row',
              paddingVertical: 12,
              borderTopWidth: 0.5,
              borderColor: t.line,
            }}
          >
            {actionItems(picked).map(action => (
              <Pressable
                key={action.icon}
                accessibilityRole='button'
                disabled={!picked.length || task.busy}
                onPress={action.press}
                style={{ flex: 1, alignItems: 'center', gap: 5, opacity: picked.length ? 1 : 0.4 }}
              >
                <ProductIcon
                  name={action.icon}
                  color={action.icon === 'trash' ? t.danger : t.text2}
                />
                <Text style={{ color: action.icon === 'trash' ? t.danger : t.text2, fontSize: 12 }}>
                  {action.title}
                </Text>
              </Pressable>
            ))}
          </View>
        )}
        {menu && (
          <ProductSheet
            busy={task.busy}
            title={menu.title}
            onClose={() => setMenu(undefined)}
            items={[
              ...actionItems([menu])
                .slice(0, 3)
                .map(action => ({ title: action.title, onPress: action.press })),
              ...(archived
                ? []
                : [
                  {
                    title: tr('chats.multiSelect'),
                    onPress: () => {
                      setSelected([String(menu.id)])
                      setMenu(undefined)
                    },
                  },
                ]),
              { title: tr('chatInfo.deleteChat'), danger: true, onPress: actionItems([menu])[3].press },
            ]}
          />
        )}
        {creating && (
          <ProductSheet
            onClose={() => setCreating(false)}
            items={[
              [tr('newChat.title'), '/chats/new'],
              [tr('chats.createGroup'), '/chats/groups/create'],
              [tr('addFriend.title'), '/chats/add-friend'],
              [tr('chats.joinGroupByID'), '/chats/groups/join'],
            ].map(([title, href]) => ({
              title,
              onPress: () => {
                setCreating(false)
                open(href as Href)
              },
            }))}
          />
        )}
        {!!(task.error || failure) && (
          <Text accessibilityRole='alert' style={{ color: t.danger, padding: 12 }}>
            {task.error || errorMessage(failure, tr)}
          </Text>
        )}
        {/* Not the network's, so it stays until restoring works; retried here rather than by signing in again. */}
        {state.attachmentsUnrestored && (
          <View style={{ padding: 12, gap: 4, alignItems: 'center' }}>
            <Text accessibilityRole='alert' style={{ color: t.danger, textAlign: 'center' }}>
              {tr('sync.attachmentRestoreFailed')}
            </Text>
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={tr('sync.retryAttachmentRestore')}
              disabled={task.busy}
              onPress={() => {
                void task.run(() => retryAttachmentRestore())
              }}
              style={{ padding: 8 }}
            >
              <Text style={{ color: t.accent }}>{tr('sync.retryAttachmentRestore')}</Text>
            </Pressable>
          </View>
        )}
        {!!deleting.length && (
          <Confirm
            error={task.error}
            message={tr('chats.deleteSelected', { count: deleting.length })}
            busy={task.busy}
            onCancel={() => setDeleting([])}
            onConfirm={() =>
              run(async () => {
                await removeConversations(deleting)
                setDeleting([])
              })
            }
          />
        )}
      </View>
      {/* The list tabs have no ProductPage, so they host toasts here (a call that fails to connect
          while this list is showing), only while in front, on a phone: on a desktop the chat
          beside it, or the empty pane, shows them. */}
      {front && !desktop && <ProductToast />}
    </SafeAreaView>
  )
}
