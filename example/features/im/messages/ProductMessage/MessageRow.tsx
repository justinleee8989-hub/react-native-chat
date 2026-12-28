import React, { useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import { Message, type MessageProps, type IMessage } from '@kesha-antonov/react-native-chat'
import type { ProductMessage as ProductMessageData } from '../../domain/model'
import { useT } from '../../i18n'
import { useRowRenderCount } from '../../navigation/entry-performance'
import { useProductLayout } from '../../ui/preferences'
import { ProductAvatar } from '../../ui/primitives'
import { useChatPill } from '../../ui/ProductChatTheme'
import { useProductTheme } from '../../ui/theme'
import { messageTimestamp } from '../presentation'
import { MessageRetry, MessageWidth } from './context'
import type { ProductMessageProps } from './types'

/** A chat row: the product's message, the oldest one marked once the whole history is here (`useChatRows`). */
type RowMessage = ProductMessageData & { imHistoryStart?: boolean }

export function ProductMessage ({
  containerWidth,
  lastOwnID,
  group,
  readCount,
  onReaders,
  onRetry,
  ...props
}: ProductMessageProps) {
  const tr = useT()
  useRowRenderCount()
  const t = useProductTheme()
  // Over a wallpaper the date and system notices sit on a pill (外观 → 聊天壁纸).
  const pill = useChatPill()
  const { desktop } = useProductLayout()
  const edge = desktop ? 28 : 12
  const [measuredWidth, setWidth] = useState<number>()
  // The list already measures its viewport before placing rows. Reuse that width so
  // text wraps once instead of every bubble reflowing after its own onLayout.
  const width = containerWidth === undefined ? measuredWidth : containerWidth - edge * 2
  const message: RowMessage = props.currentMessage
  const date = new Date(message.createdAt)
  const previous = props.previousMessage
  const next = props.nextMessage
  // What separates two messages (the newer one's time, the space above it) is drawn under the
  // older one. Drawn above the newer one, the row at the top of the loaded history changed height
  // when the next older page came (until then it had no message before it), and as the row the
  // list holds still, everything under it jumped. The oldest message has its time over it once
  // the whole history is here.
  const before = !previous?.createdAt && message.imHistoryStart
    ? boundary(undefined, message)
    : undefined
  const after = next?.createdAt ? boundary(message, next) : undefined
  const timeLabel = (at: IMessage['createdAt']) => (
    <Text
      style={[
        {
          color: t.text3,
          fontSize: 12,
          textAlign: 'center',
          lineHeight: 16,
          marginTop: 14,
          marginBottom: 8,
        },
        pill && { ...pill, alignSelf: 'center', overflow: 'hidden', borderRadius: 10, paddingHorizontal: 10, paddingVertical: 2 },
      ]}
    >
      {messageTimestamp(new Date(at), tr)}
    </Text>
  )
  const last =
    !next?.user ||
    next.system ||
    next.user._id !== message.user._id ||
    new Date(next.createdAt).getTime() - date.getTime() > 5 * 60 * 1000
  const status = message.isFailed
    ? message.failedReason || tr('message.sendFailed')
    : message.pending
      ? tr('message.sending')
      : message._id === lastOwnID
        ? group
          ? readCount === undefined
            ? tr('message.viewReaders')
            : tr('message.readByCount', { count: readCount })
          : message.received
            ? tr('message.read')
            : tr('message.sent')
        : ''
  return (
    <View
      style={{ paddingHorizontal: edge }}
      onLayout={containerWidth === undefined ? event => setWidth(event.nativeEvent.layout.width - edge * 2) : undefined}
    >
      <MessageWidth.Provider value={width}>
        {before?.time && timeLabel(message.createdAt)}
        {!!before?.space && <View style={{ height: before.space }} />}
        <View
          style={{
            flexDirection: props.position === 'right' ? 'row-reverse' : 'row',
            alignItems: 'center',
            gap: 8,
          }}
        >
          {group && props.position === 'left' && !message.system && (
            <View style={{ width: 30, alignSelf: 'flex-end' }}>
              {last && (
                <Pressable
                  accessibilityRole='button'
                  accessibilityLabel={tr('message.viewProfileOf', { name: message.user.name || message.user._id })}
                  onPress={() =>
                    (
                      props as MessageProps<IMessage> & {
                        onPressAvatar?: (user: IMessage['user']) => void
                      }
                    ).onPressAvatar?.(message.user)
                  }
                >
                  <ProductAvatar
                    id={message.user._id}
                    title={message.user.name || String(message.user._id)}
                    uri={typeof message.user.avatar === 'string' ? message.user.avatar : undefined}
                    size={30}
                  />
                </Pressable>
              )}
            </View>
          )}
          <View style={{ flex: 1 }}>
            <MessageRetry.Provider value={message.isFailed && onRetry ? () => onRetry(message) : undefined}>
              <Message
                {...props}
                isAvatarVisible={false}
                containerStyle={{
                  left: {
                    ...props.containerStyle?.left,
                    marginHorizontal: 0,
                    marginBottom: 0,
                    marginTop: 0,
                  },
                  right: {
                    ...props.containerStyle?.right,
                    marginHorizontal: 0,
                    marginBottom: 0,
                    marginTop: 0,
                  },
                }}
                renderSystemMessage={({ currentMessage }) => (
                  <View
                    style={{
                      alignSelf: 'center',
                      maxWidth: '80%',
                      marginVertical: 8,
                      paddingVertical: 4,
                      paddingHorizontal: 10,
                      borderRadius: 10,
                      backgroundColor: pill?.backgroundColor ?? '#7878801f',
                    }}
                  >
                    <Text
                      style={{ color: t.text2, fontSize: 12, lineHeight: 16, textAlign: 'center' }}
                    >
                      {currentMessage.text}
                    </Text>
                  </View>
                )}
              />
            </MessageRetry.Provider>
          </View>
        </View>
        {!!status && props.position === 'right' && (
          <Pressable
            disabled={!group || message._id !== lastOwnID}
            accessibilityRole={group ? 'button' : 'text'}
            onPress={() => onReaders(message)}
          >
            <Text
              style={{
                color: message.isFailed ? t.danger : group ? t.accent : t.text3,
                fontSize: 11.5,
                textAlign: 'right',
                marginRight: 6,
                marginTop: 3,
                marginBottom: 0,
              }}
            >
              {status}
            </Text>
          </Pressable>
        )}
        {after?.time && timeLabel(next!.createdAt)}
        {!!after?.space && <View style={{ height: after.space }} />}
      </MessageWidth.Provider>
    </View>
  )
}

const MINUTE = 60 * 1000

/**
 * What sits between two neighbouring messages: the newer one's time when more than 15 minutes
 * passed, then the space above the newer one - 10 where it opens a sender's run (another sender,
 * a notice before it, or 5 minutes apart), 2 within one, none above a notice, which keeps its own.
 */
function boundary (older: IMessage | undefined, newer: IMessage) {
  const gap = older?.createdAt
    ? new Date(newer.createdAt).getTime() - new Date(older.createdAt).getTime()
    : Infinity
  const opensRun = !older?.user || !!older.system || older.user._id !== newer.user?._id || gap > 5 * MINUTE
  return { time: gap > 15 * MINUTE, space: newer.system ? 0 : opensRun ? 10 : 2 }
}
