import React, { useContext } from 'react'
import { Text, View } from 'react-native'
import { Bubble, type BubbleProps, type IMessage } from '@kesha-antonov/react-native-chat'
import { GestureDetector, useTapGesture } from 'react-native-gesture-handler'
import type { IMMessage } from '../../domain/types'
import { useT } from '../../i18n'
import { useProductLayout } from '../../ui/preferences'
import { useChatThemeLook } from '../../ui/ProductChatTheme'
import { ProductIcon } from '../../ui/ProductIcon'
import { useProductTheme } from '../../ui/theme'
import { ProductAudio } from '../ProductAudio'
import { ProductContextMenu } from '../ProductContextMenu'
import { ProductFile } from '../ProductFile'
import { ProductMessageImage, ProductMessageText, ProductReactions } from '../ProductMessageParts'
import { ProductQuote } from '../ProductQuote'
import { MessageRetry, MessageWidth } from './context'

const noMeta = () => null
/**
 * A failed message's retry. A gesture-handler tap, not a `Pressable`: it sits in the row, under the
 * row's swipe and long-press gestures, which on Android can take a finger's touch from React Native
 * before it is released.
 */
function RetryButton ({ onRetry, messageID }: { onRetry: () => void, messageID: string | number }) {
  const tr = useT()
  const t = useProductTheme()
  const gesture = useTapGesture({
    runOnJS: true,
    hitSlop: 10,
    onDeactivate: event => {
      if (!event.canceled)
        onRetry()
    },
  })
  return (
    <GestureDetector gesture={gesture}>
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel={tr('message.retrySend')}
        testID={'message-retry-' + messageID}
        onAccessibilityTap={onRetry}
        style={{
          width: 24,
          height: 24,
          borderRadius: 12,
          backgroundColor: t.danger,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ProductIcon name='warn' size={16} color={t.onAccent} />
      </View>
    </GestureDetector>
  )
}
export function ProductBubble (props: BubbleProps<IMessage>) {
  const width = useContext(MessageWidth)
  const retry = useContext(MessageRetry)
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const raw = (props.currentMessage as IMessage & { imRaw?: IMMessage }).imRaw
  const messageID = props.currentMessage._id
  const previous = props.previousMessage
  const first =
    !previous?.user ||
    previous.system ||
    previous.user._id !== props.currentMessage.user._id ||
    new Date(props.currentMessage.createdAt).getTime() - new Date(previous.createdAt).getTime() >
      5 * 60 * 1000
  const showName = props.isUsernameVisible && props.position === 'left' && first
  const next = props.nextMessage
  const last =
    !next?.user ||
    next.user._id !== props.currentMessage.user._id ||
    new Date(next.createdAt).getTime() - new Date(props.currentMessage.createdAt).getTime() >
      5 * 60 * 1000
  // 我的 → 外观 → 聊天主题 sets the radius and the sharper corner a group ends on.
  const { radius, corner } = useChatThemeLook().preset
  const corners = {
    borderRadius: radius,
    borderTopLeftRadius: radius,
    borderTopRightRadius: radius,
    borderBottomLeftRadius: last && props.position === 'left' ? corner : radius,
    borderBottomRightRadius: last && props.position === 'right' ? corner : radius,
    maxWidth: width ? width * (desktop ? 0.62 : 0.76) : undefined,
    // A photo or video fills its bubble (`ProtectedMedia`): the bubble's corners cut it.
    ...(raw?.encryptedAttachment?.kind === 'image' || raw?.encryptedAttachment?.kind === 'video' ? { overflow: 'hidden' as const } : {}),
  }
  const bubble = (
    <Bubble
      {...props}
      isContextMenuEnabled
      isUsernameVisible={false}
      renderMessageAudio={part => <ProductAudio {...part} />}
      renderMessageFile={part => <ProductFile {...part} encryptedAttachment={raw?.encryptedAttachment} upload={raw?.protectedUpload} />}
      renderMessageText={part => <ProductMessageText {...part} />}
      renderMessageImage={part => <ProductMessageImage {...part} />}
      bottomContainerStyle={{ left: { display: 'none' }, right: { display: 'none' } }}
      messageReply={{
        ...props.messageReply,
        renderMessageReply: quote => <ProductQuote {...quote} selfID={props.user?._id} />,
      }}
      reactions={
        props.currentMessage.sent
          ? {
            ...props.reactions,
            renderReactions: reactionProps => <ProductReactions {...reactionProps} />,
          }
          : { ...props.reactions, isEnabled: false }
      }
      renderContextMenu={part => <ProductContextMenu {...part} />}
      wrapperStyle={{
        left: { ...props.wrapperStyle?.left, ...corners },
        right: { ...props.wrapperStyle?.right, ...corners },
      }}
      renderTime={noMeta}
      renderTicks={noMeta}
    />
  )
  // A failed message's retry sits beside the bubble, centred on it. Drawn here and not by the row:
  // the row's box is as wide as the list, so a button beside the box sat at the far side of the screen.
  if (retry)
    return (
      <View testID={'message-bubble-' + messageID} style={{ flex: 1, flexDirection: 'row-reverse', alignItems: 'center', gap: 8 }}>
        <View style={{ flexShrink: 1 }}>{bubble}</View>
        <RetryButton onRetry={retry} messageID={messageID} />
      </View>
    )
  return (
    <View testID={'message-bubble-' + messageID} style={{ flex: 1 }}>
      {showName && (
        <Text
          numberOfLines={1}
          style={{ color: t.text2, fontSize: 12, marginLeft: 12, marginBottom: 3 }}
        >
          {props.currentMessage.user.name || props.currentMessage.user._id}
        </Text>
      )}
      {bubble}
    </View>
  )
}
