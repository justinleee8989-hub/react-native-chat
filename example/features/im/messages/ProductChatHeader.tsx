import React from 'react'
import { Pressable, Text, View } from 'react-native'
import { useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { Conversation } from '../domain/types'
import { useT } from '../i18n'
import { useDesktopNavigation } from '../navigation/DesktopNavigation'
import { useProductLayout } from '../ui/preferences'
import { ProductAvatar } from '../ui/primitives'
import { ProductIconButton } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { productMetrics } from '../ui/tokens'

export function ProductChatHeader ({
  conversation,
  typing,
  notice,
  memberCount,
  presence,
  online,
  onCall,
  onMore,
}: {
  conversation: Conversation
  typing: string
  /** The connection, when it is worth saying (`useConnectionNotice`): said in place of the line under the name. */
  notice?: string
  memberCount?: number
  /** A one-to-one chat's 在线 or last seen, said in place of 单聊 once known. */
  presence?: string
  online?: boolean
  /** Left out where there is no one to call (收藏夹). */
  onCall?: () => void
  onMore: () => void
}) {
  const tr = useT()
  const router = useRouter()
  const t = useProductTheme()
  const navigation = useDesktopNavigation()
  const { desktop } = useProductLayout()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={{
        backgroundColor: t.bg,
        paddingTop: desktop ? 0 : insets.top,
        borderBottomWidth: 0.5,
        borderColor: t.line,
      }}
    >
      <View
        style={{
          height: desktop ? 60 : 52,
          // On a desktop the bar lines up with the messages under it (`messagesContainerStyle` in ChatScreen).
          ...(desktop && { maxWidth: productMetrics.chatWidth, width: '100%', alignSelf: 'center' }),
          flexDirection: 'row',
          alignItems: 'center',
          paddingLeft: desktop ? 16 : 6,
          paddingRight: desktop ? 12 : 6,
        }}
      >
        {(!desktop || navigation?.canGoBackInSection) && (
          <ProductIconButton
            name='back'
            label={tr('common.back')}
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/chats'))}
          />
        )}
        {desktop && (
          <Pressable
            accessibilityRole='button'
            accessibilityLabel={tr('chatInfo.title')}
            // The avatar and the name open the chat's info as the button does: a page, or on a desktop the panel.
            onPress={onMore}
            style={{ marginLeft: 4 }}
          >
            <ProductAvatar
              group={!!conversation.groupID}
              id={conversation.groupID || conversation.userID || conversation.conversationID}
              title={conversation.showName}
              uri={conversation.faceURL}
              size={38}
            />
          </Pressable>
        )}
        <Pressable
          onPress={onMore}
          accessibilityRole='button'
          accessibilityLabel={tr('chatInfo.title')}
          style={{
            flex: 1,
            minWidth: 0,
            paddingLeft: desktop ? 8 : 44,
            paddingRight: desktop ? 8 : 0,
          }}
        >
          <Text
            numberOfLines={1}
            style={{
              color: t.text,
              fontWeight: '600',
              fontSize: 17,
              textAlign: desktop ? 'left' : 'center',
            }}
          >
            {conversation.showName}
          </Text>
          <Text
            style={{
              color: typing && !notice ? t.accent : online && !notice ? t.ok : t.text3,
              fontSize: 12,
              textAlign: desktop ? 'left' : 'center',
            }}
          >
            {notice ||
              typing ||
              (conversation.groupID
                ? memberCount === undefined
                  ? tr('header.group')
                  : tr('header.memberCount', { count: memberCount })
                : presence || tr('header.private'))}
          </Text>
        </Pressable>
        {!!onCall && <ProductIconButton name='phone' label={tr('contacts.call')} onPress={onCall} />}
        <ProductIconButton name='more' label={tr('chatInfo.title')} onPress={onMore} />
      </View>
    </View>
  )
}
