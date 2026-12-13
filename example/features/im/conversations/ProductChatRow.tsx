import React, { useContext, useEffect, useMemo, useRef, useState } from 'react'
import { type GestureResponderEvent, Platform, Text, View } from 'react-native'
import {
  getChatPreview,
  useLabels,
  type User,
  type ChatListItem,
} from '@kesha-antonov/react-native-chat'
import ReanimatedSwipeable, { type SwipeableMethods } from 'react-native-gesture-handler/ReanimatedSwipeable'
import type { ProductMessage } from '../domain/model'
import { useT } from '../i18n'
import { shortTime } from '../messages/presentation'
import { badgeCount } from '../ui/badge-count'
import { useProductLayout } from '../ui/preferences'
import { ProductAvatar } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'
import { ChatRowSwipeContext, type SwipeRow } from './chat-row-swipe'

/** The width of each action a swipe reveals. */
const ACTION_WIDTH = 80
/** A rightward offset no drag reaches: a closed row does not take a drag to the right. */
const CLOSED_NO_RIGHT_DRAG = 100000
/** How far a touch may move and still be a tap. */
const TAP_SLOP = 10

/** Where on the page a press event is; nothing when it carries no point (a screen reader's tap). */
function pagePoint (event: GestureResponderEvent | undefined) {
  const native = event?.nativeEvent
  return typeof native?.pageX === 'number' && typeof native?.pageY === 'number' ? { x: native.pageX, y: native.pageY } : undefined
}

function ProductChatRowView ({
  chat,
  testID,
  last,
  archived,
  selected,
  selecting,
  active,
  onPress,
  onPressIn,
  onMenu,
  onArchive,
  onDelete,
  user,
  offline,
  mentioned,
}: {
  /** An unread message mentions this user, or everyone: 有人@我 before the preview. */
  mentioned?: 'me' | 'all'
  chat: ChatListItem & { avatarID?: string, previewPending?: boolean }
  /** Without a connection a cached row's missing preview is not on its way. */
  offline?: boolean
  testID?: string
  last?: boolean
  archived?: boolean
  user?: User
  selected: boolean
  selecting: boolean
  active: boolean
  onPressIn?: () => void
  onPress: () => void
  onMenu: () => void
  /** Swiping the row left reveals 归档 (取消归档 in the archive) and 删除 (on a phone). */
  onArchive?: () => void
  onDelete?: () => void
}) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const labels = useLabels()
  const archiveLabel = archived ? tr('chats.unarchive') : tr('chats.archive')
  const summary = getChatPreview(chat, labels, user)
  // An encrypted photo, video or voice message is a file to the chat library: say what it is, not its file's name.
  const kind = (chat.lastMessage as ProductMessage | undefined)?.attachmentKind
  const content = summary.attachment && kind && kind !== 'file'
    ? { ...summary, attachment: kind === 'image' ? labels.chatListPhoto : kind === 'video' ? labels.video : labels.voiceMessage }
    : summary
  const date = chat.lastMessage?.createdAt ? new Date(chat.lastMessage.createdAt) : undefined
  const time = date ? shortTime(date.getTime(), tr) : ''
  const web =
    Platform.OS === 'web'
      ? {
        onContextMenu: (event: { preventDefault: () => void }) => {
          event.preventDefault()
          onMenu()
        },
      }
      : {}
  const preview = chat.typingUsers?.length
    ? tr('chats.typing')
    : chat.draft
      ? tr('chats.draft', { text: chat.draft })
      : `${content.prefix || ''}${content.attachment || content.text}`
  // A grey bar where the preview will be, as the page skeletons draw it; not offline, where it would
  // stay until the connection is back.
  const placeholder = !offline && chat.previewPending && !chat.typingUsers?.length && !chat.draft
  // A screen reader hears the whole row, as it is seen: who, what was said, when, and how much is unread.
  const rowLabel = [
    chat.title,
    preview,
    time,
    chat.unreadCount ? tr('chats.unreadCount', { count: chat.unreadCount }) : '',
  ].filter(Boolean).join(', ')
  // Swiping left reveals the row's actions, as in the phone's own lists; the desktop and the web
  // keep the right-click menu. Long-press still opens the full menu.
  const swipeable = Platform.OS !== 'web' && !desktop && !!onArchive && !!onDelete
  const group = useContext(ChatRowSwipeContext)
  const swipeRef = useRef<SwipeableMethods>(null)
  // The group holds this row by an object of its own, not the swipeable's methods, which change.
  const row = useMemo<SwipeRow>(() => ({ close: () => swipeRef.current?.close() }), [])
  // The actions mount once a swipe starts and go when the row has closed: mounted on every row,
  // they added about ten views a row to the list.
  const [revealed, setRevealed] = useState(false)
  useEffect(() => {
    if (selecting)
      row.close()
  }, [selecting, row])
  useEffect(() => () => group?.closed(row), [group, row])
  // A touch that moved is a drag, not a tap. Moving along the row stays inside it, so the press
  // was not cancelled and a drag across a row in 多选 toggled it; elsewhere the swipe or the
  // list's scroll takes such a touch before it ends.
  const pressStart = useRef<{ x: number, y: number } | undefined>(undefined)
  const movedSinceTouchStart = (event: GestureResponderEvent) => {
    const start = pressStart.current
    const end = pagePoint(event)
    return !!start && !!end && Math.hypot(end.x - start.x, end.y - start.y) > TAP_SLOP
  }
  const act = (action?: () => void) => {
    row.close()
    action?.()
  }
  const rowView = (
    <Pressable
      {...web}
      testID={testID}
      accessibilityRole='button'
      accessibilityLabel={rowLabel}
      accessibilityState={{ selected }}
      accessibilityActions={swipeable ? [{ name: 'archive', label: archiveLabel }, { name: 'delete', label: tr('common.delete') }] : undefined}
      onAccessibilityAction={event => act(event.nativeEvent.actionName === 'archive' ? onArchive : onDelete)}
      // A tap while another row is open only closes that row, as the phone's own lists do.
      onPress={event => {
        const moved = movedSinceTouchStart(event)
        pressStart.current = undefined
        if (!group?.swallowTap() && !moved)
          onPress()
      }}
      // Where the finger came down: the press-in waits 100 ms (`ProductPressable`), and a quick
      // drag gets it only at its end, with the end's point.
      // It also tells the page's touch start that this touch is in this row, which it then leaves
      // open (`chat-row-swipe`).
      onTouchStart={event => {
        pressStart.current = pagePoint(event)
        group?.touchRow(row)
      }}
      onPressIn={onPressIn}
      onLongPress={onMenu}
      style={({ pressed }) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 14,
        height: 72,
        paddingHorizontal: desktop ? 14 : 20,
        marginHorizontal: desktop ? 6 : 0,
        borderRadius: desktop ? 12 : 0,
        // The open chat: blue beside the list on a desktop. On a phone the chat covers the list and
        // the row shows only as the chat slides in, so it keeps the pressed grey: blue there made
        // a tap change the row's colour twice (grey, then blue).
        backgroundColor:
            selected || (active && desktop)
              ? t.accentWeak
              : pressed || active || (chat.isPinned && !archived)
                ? t.surface2
                : t.page,
      })}
    >
      {selecting && (
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 11,
            borderWidth: 1.5,
            borderColor: selected ? t.accent : t.text3,
            backgroundColor: selected ? t.accent : 'transparent',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {selected && <ProductIcon name='check' size={14} color={t.onAccent} />}
        </View>
      )}
      <ProductAvatar
        group={chat.kind === 'group'}
        id={chat.avatarID || chat.id}
        title={chat.title}
        uri={chat.avatar}
        size={52}
      />
      <View
        style={{
          flex: 1,
          gap: 5,
          minWidth: 0,
          alignSelf: 'stretch',
          justifyContent: 'center',
        }}
      >
        {!desktop && !last && (
          <View
            testID='chat-row-separator'
            style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 0.5, backgroundColor: t.line }}
          />
        )}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text
            numberOfLines={1}
            style={{ flex: 1, color: t.text, fontSize: 16, fontWeight: '600' }}
          >
            {chat.title}
          </Text>
          {chat.isMuted && <ProductIcon name='bellOff' size={14} color={t.text3} />}
          <Text style={{ color: t.text3, fontSize: 12 }}>{time}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <Text
              numberOfLines={1}
              style={{
                color: chat.typingUsers?.length ? t.accent : chat.draft ? t.danger : t.text2,
                fontSize: 14,
              }}
            >
              {!!mentioned && !!chat.unreadCount && !chat.draft && (
                <Text style={{ color: t.danger }}>{tr(mentioned === 'me' ? 'chats.mentionedMe' : 'chats.mentionedAll')}</Text>
              )}
              {/* A space keeps the line's height, so the row does not move when the preview comes. */}
              {placeholder ? ' ' : preview}
            </Text>
            {placeholder && (
              <View
                testID='chat-row-preview-placeholder'
                style={{ position: 'absolute', left: 0, width: '55%', height: 10, borderRadius: 4, backgroundColor: t.surface2 }}
              />
            )}
          </View>
          {!!chat.unreadCount ? (
            <View
              style={{
                backgroundColor: chat.isMuted ? t.text3 : t.accent,
                borderRadius: 10,
                minWidth: 20,
                paddingHorizontal: 5,
                alignItems: 'center',
              }}
            >
              <Text style={{ color: t.onAccent, fontSize: 12, lineHeight: 20 }}>
                {badgeCount(chat.unreadCount)}
              </Text>
            </View>
          ) : (
            !archived && chat.isPinned && <ProductIcon name='pin' size={14} color={t.text3} />
          )}
        </View>
      </View>
    </Pressable>
  )
  if (!swipeable)
    return rowView
  return (
    <ReanimatedSwipeable
      ref={swipeRef}
      enabled={!selecting}
      // A closed row takes only a drag to the left: one to the right is the system's, the iOS
      // swipe back from the screen's edge, which the row took on the archive page. Once open, a
      // drag to the right closes it.
      dragOffsetFromLeft={revealed ? 10 : CLOSED_NO_RIGHT_DRAG}
      friction={1}
      overshootRight={false}
      rightThreshold={ACTION_WIDTH}
      onSwipeableOpenStartDrag={() => setRevealed(true)}
      onSwipeableWillOpen={() => {
        setRevealed(true)
        group?.opened(row)
        // Loaded on first use: at the top it pulled Expo's native modules into the row's tests.
        void import('expo-haptics').then(haptics => haptics.selectionAsync()).catch(() => {})
      }}
      onSwipeableClose={() => {
        group?.closed(row)
        setRevealed(false)
      }}
      renderRightActions={() => (
        <View style={{ width: ACTION_WIDTH * 2, flexDirection: 'row' }}>
          {revealed && (
            <>
              <SwipeAction icon='archive' label={archiveLabel} color={t.text3} onTouchStart={() => group?.touchRow(row)} onPress={() => act(onArchive)} />
              <SwipeAction icon='trash' label={tr('common.delete')} color={t.danger} onTouchStart={() => group?.touchRow(row)} onPress={() => act(onDelete)} />
            </>
          )}
        </View>
      )}
    >
      {rowView}
    </ReanimatedSwipeable>
  )
}

function SwipeAction ({ icon, label, color, onTouchStart, onPress }: {
  icon: 'archive' | 'trash'
  label: string
  color: string
  onTouchStart: () => void
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      onTouchStart={onTouchStart}
      onPress={onPress}
      style={{ width: ACTION_WIDTH, alignItems: 'center', justifyContent: 'center', gap: 4, backgroundColor: color }}
    >
      <ProductIcon name={icon} size={22} color='#FFFFFF' />
      <Text style={{ color: '#FFFFFF', fontSize: 13 }}>{label}</Text>
    </Pressable>
  )
}

/**
 * A row redraws when what it shows changes, not on every render of the list: the list re-renders on
 * any store change, and redrawing every row then made the list stutter. Its handlers are left out of
 * the comparison: they are made anew on each render of the list, and what they read that a row
 * shows (selecting, archived) is compared here.
 */
export const ProductChatRow = React.memo(ProductChatRowView, (before, after) => {
  for (const key of Object.keys({ ...before, ...after }) as (keyof typeof before)[]) {
    if (typeof before[key] === 'function' || typeof after[key] === 'function') {
      if (!before[key] !== !after[key])
        return false
      continue
    }
    if (key === 'user' ? before.user?._id !== after.user?._id : !Object.is(before[key], after[key]))
      return false
  }
  return true
})
