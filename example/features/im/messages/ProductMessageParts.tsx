import React, { useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import {
  MessageImage,
  MessageText,
  type IMessage,
  type LinkMatcher,
  type MessageReactionsDisplayProps,
  type RenderMessageImageProps,
  type RenderMessageTextProps,
  type ReplyPreviewProps,
} from '@kesha-antonov/react-native-chat'
import { messageSummary, type ProductMessage } from '../domain/model'
import type { EncryptedAttachmentDescriptor } from '../domain/types'
import { useT } from '../i18n'
import { useProductLayout } from '../ui/preferences'
import { useSentPartColor } from '../ui/ProductChatTheme'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { productMetrics } from '../ui/tokens'
import { ProductImagePreview } from './ProductImagePreview'

export function ProductMessageText (props: RenderMessageTextProps<IMessage>) {
  const tr = useT()
  const t = useProductTheme()
  const sent = useSentPartColor()
  const color = props.position === 'right' ? sent : t.text
  const mentions = (props.currentMessage as ProductMessage).mentions
  // The @names a mention message marks, bold (in the accent color in a received message); the
  // library's own mention matcher is word-based and misses Chinese names.
  const matchers = useMemo<LinkMatcher[] | undefined>(() => {
    if (!mentions?.length)
      return undefined
    const names = [...new Set(mentions)].sort((a, b) => b.length - a.length).map(name => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const style = { fontWeight: '600' as const, color: props.position === 'right' ? sent : t.accent }
    return [{
      type: 'mention',
      pattern: new RegExp(`@(?:${names.join('|')})`, 'g'),
      renderLink: (text: string, _url: string, index: number) => <Text key={`mention-${index}`} style={style}>{text}</Text>,
    }]
  }, [mentions, props.position, sent, t.accent])
  return (
    <MessageText
      {...props}
      matchers={matchers}
      linkStyle={{
        left: { color, textDecorationLine: 'underline' },
        right: { color, textDecorationLine: 'underline' },
      }}
      trailing={
        props.currentMessage.isEdited ? (
          <Text accessibilityLabel={tr('message.edited')} style={{ color, fontSize: 11, opacity: 0.6 }}>
            {tr('message.editedMark')}
          </Text>
        ) : undefined
      }
    />
  )
}

/** Whether the attachment came with an encrypted thumbnail to show before (or instead of) the original. */
export const hasThumbnail = (media: Pick<EncryptedAttachmentDescriptor, 'thumb' | 'thumbSize'>) =>
  !!media.thumb && media.thumbSize !== undefined

/** The largest photo sent without a thumbnail that shows itself in its place, as large as a thumbnail may be. */
const PREVIEW_ORIGINAL_LIMIT = 2 * 1024 * 1024

/**
 * What a photo or video shows before it is opened: its thumbnail; a small photo sent without one, the
 * photo itself, rather than an icon to tap (2026-12-15); otherwise nothing (`undefined`).
 */
export const previewRole = (media: Pick<EncryptedAttachmentDescriptor, 'kind' | 'size' | 'thumb' | 'thumbSize'>): 'thumbnail' | 'original' | undefined =>
  hasThumbnail(media) ? 'thumbnail' : media.kind === 'image' && media.size > 0 && media.size <= PREVIEW_ORIGINAL_LIMIT ? 'original' : undefined

/** How large a photo or video shows in a message: by its shape, larger on desktop. */
export function mediaTileSize (width: number | undefined, height: number | undefined, desktop: boolean) {
  const portrait = (height || 0) > (width || Infinity)
  return portrait
    ? { width: desktop ? 220 : 170, height: desktop ? 290 : 220 }
    : { width: desktop ? 280 : 210, height: desktop ? 200 : 150 }
}

export function ProductMessageImage (props: RenderMessageImageProps<IMessage>) {
  const [preview, setPreview] = useState<string>()
  const { desktop } = useProductLayout()
  const image = props.currentMessage as IMessage & { imageWidth?: number, imageHeight?: number }
  const next = props.nextMessage
  const last =
    !next?.user ||
    next.system ||
    next.user._id !== props.currentMessage.user._id ||
    new Date(next.createdAt).getTime() - new Date(props.currentMessage.createdAt).getTime() >
      5 * 60 * 1000
  return (
    <>
      <MessageImage
        {...props}
        onPressImage={message => setPreview(message.image)}
        containerStyle={{
          overflow: 'hidden',
          borderRadius: 20,
          borderBottomLeftRadius: last && props.position === 'left' ? 6 : 20,
          borderBottomRightRadius: last && props.position === 'right' ? 6 : 20,
        }}
        imageStyle={{
          minWidth: 0,
          ...mediaTileSize(image.imageWidth, image.imageHeight, desktop),
          maxWidth: '100%',
          borderRadius: 0,
        }}
      />
      {preview && <ProductImagePreview uri={preview} onClose={() => setPreview(undefined)} />}
    </>
  )
}

export function ProductReactions ({
  reactions,
  currentUserId,
  onReactionPress,
  position,
}: MessageReactionsDisplayProps<IMessage>) {
  const t = useProductTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 4,
        marginTop: 3,
        marginHorizontal: 4,
        marginBottom: 2,
        alignSelf: position === 'right' ? 'flex-end' : 'flex-start',
      }}
    >
      {reactions
        .filter(reaction => reaction.userIds.length)
        .map(reaction => {
          const selected = currentUserId !== undefined && reaction.userIds.includes(currentUserId)
          return (
            <Pressable
              key={reaction.emoji}
              accessibilityRole='button'
              accessibilityLabel={`${reaction.emoji} ${reaction.userIds.length}`}
              accessibilityState={{ selected }}
              onPress={() => onReactionPress?.(reaction.emoji)}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 4,
                height: 26,
                paddingHorizontal: 8,
                borderRadius: 13,
                backgroundColor: selected ? t.accentWeak : t.surface,
                borderWidth: selected ? 0 : 0.5,
                borderColor: t.line,
              }}
            >
              <Text style={{ fontSize: 13 }}>{reaction.emoji}</Text>
              <Text style={{ fontSize: 13, color: selected ? t.accent : t.text2 }}>
                {reaction.userIds.length}
              </Text>
            </Pressable>
          )
        })}
    </View>
  )
}

export function ProductReplyPreview ({
  replyMessage,
  mode,
  selfID,
  onClearReply,
}: ReplyPreviewProps & { selfID?: string }) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const title =
    mode === 'edit'
      ? tr('composer.editing')
      : tr('composer.replyTo', { name: String(replyMessage.user._id) === selfID ? tr('composer.yourself') : replyMessage.user.name || replyMessage.user._id })
  const summary = messageSummary(replyMessage, tr)
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingTop: 8,
        paddingLeft: desktop ? 20 : 16,
        paddingRight: desktop ? 20 : 8,
        width: '100%',
        maxWidth: productMetrics.chatWidth,
        alignSelf: 'center',
      }}
    >
      <View
        style={{ width: 3, alignSelf: 'stretch', borderRadius: 2, backgroundColor: t.accent }}
      />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          style={{ color: t.accent, fontSize: 13, lineHeight: 18, fontWeight: '600' }}
        >
          {title}
        </Text>
        <Text numberOfLines={1} style={{ color: t.text2, fontSize: 13, lineHeight: 18 }}>
          {summary}
        </Text>
      </View>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={tr('common.cancel')}
        onPress={onClearReply}
        style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center' }}
      >
        <ProductIcon name='close' size={20} color={t.text2} />
      </Pressable>
    </View>
  )
}
