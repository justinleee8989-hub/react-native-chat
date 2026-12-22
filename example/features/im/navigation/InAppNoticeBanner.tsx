import React, { useEffect, useEffectEvent, useRef } from 'react'
import { AppState, Platform, StyleSheet, Text, View } from 'react-native'
import { createAudioPlayer } from 'expo-audio'
import * as Haptics from 'expo-haptics'
import { type Href } from 'expo-router'
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useAppLock } from '../application/app-lock'
import { dismissInAppNotice, type InAppNotice, setNoticeGlobalMuted, useInAppNotice } from '../application/in-app-notice'
import { profile } from '../application/profile'
import { deletionCancelNoticeShown, prefetchConversationHistory, useOpenIM, useOpenIMSelector } from '../application/store'
import { toMessage } from '../domain/model'
import { useT } from '../i18n'
import { showProductToast } from '../shared/ProductToast'
import { canVibrate, noticePreferences, useProductLayout } from '../ui/preferences'
import { ProductAvatar } from '../ui/primitives'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'
import { TopLayer } from '../ui/TopLayer'
import { useMasterNavigation } from './DesktopNavigation'
import { showSystemNotice } from './system-notice'
import { HISTORY_WAIT } from './useChatEntry'

let chime: ReturnType<typeof createAudioPlayer> | undefined
function playChime () {
  // Created on first use: Expo's web player needs a document, never there during SSR.
  if (!chime)
    chime = createAudioPlayer(require('./notice.wav'))
  void chime.seekTo(0).then(() => chime?.play()).catch(() => {})
}

/** 消息通知 → App 内提醒: the top banner for a message that arrives while its chat is not open. */
export default function InAppNoticeBanner () {
  const { session, deletionCanceled } = useOpenIM('session', 'deletionCanceled')
  const tr = useT()
  const notice = useInAppNotice()
  const lock = useAppLock()
  const userID = session?.userID
  useEffect(() => {
    if (!deletionCanceled)
      return
    showProductToast(tr('deleteAccount.canceled'))
    deletionCancelNoticeShown()
  }, [deletionCanceled, tr])
  // 全局免打扰 is the account's: read once per sign-in, then kept current by 消息通知.
  useEffect(() => {
    setNoticeGlobalMuted(false)
    if (userID)
      void profile.self().then(self => setNoticeGlobalMuted(self.globalRecvMsgOpt === 2)).catch(() => {})
  }, [userID])
  if (!session || !notice || lock.locked)
    return null
  return <TopLayer><Banner key={notice.key} notice={notice} /></TopLayer>
}

function Banner ({ notice }: { notice: InAppNotice }) {
  const tr = useT()
  const t = useProductTheme()
  const openMaster = useMasterNavigation()
  const insets = useSafeAreaInsets()
  const cachedID = notice.conversation.conversationID
  const cached = useOpenIMSelector(state => !!state.messages[cachedID]?.length, [cachedID])
  const { desktop } = useProductLayout()
  const alerted = useRef(false)
  const { conversation, message } = notice
  const group = !!conversation.groupID
  const sender = message.senderNickname || message.sendID || ''
  const preview = noticePreferences.preview()
  const text = preview
    ? (group ? `${sender}: ` : '') + (toMessage(message, tr).text || tr('inApp.newMessage'))
    : group ? tr('inApp.newMessageFrom', { name: sender }) : tr('inApp.newMessage')
  const open = () => {
    dismissInAppNotice()
    // The sample from 消息通知 → 试一下 has no chat behind it.
    const id = conversation.conversationID
    if (!id)
      return
    const href = `/chats/${encodeURIComponent(id)}` as Href
    // As from the list (`useChatEntry`): a chat not read yet waits a moment for its history,
    // or it slid in empty for a frame before the messages came.
    if (cached) {
      openMaster(href)
      return
    }
    void Promise.race([prefetchConversationHistory(id), new Promise(resolve => setTimeout(resolve, HISTORY_WAIT))])
      .catch(() => {})
      .then(() => openMaster(href))
  }
  const openFromSystem = useEffectEvent(open)
  // On a computer the window may be behind others, where a banner in it is not seen: the system
  // says it too, as the banner would. The Mac app said nothing then (2026-12-18).
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined' || document.hasFocus())
      return
    // Kept after the banner goes: whoever was away has not seen it yet.
    // Its sound only where the app's own chime does not play (a hidden window).
    const silent = !noticePreferences.sound() || AppState.currentState === 'active'
    showSystemNotice(conversation.showName, text, conversation.conversationID, silent, () => {
      window.focus()
      openFromSystem()
    })
  }, [conversation.showName, conversation.conversationID, text])
  useEffect(() => {
    if (alerted.current || AppState.currentState !== 'active')
      return
    alerted.current = true
    if (noticePreferences.sound())
      playChime()
    if (canVibrate && noticePreferences.vibrate())
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {})
  }, [])
  return (
    <View pointerEvents='box-none' style={[styles.layer, { top: insets.top + 6, alignItems: desktop ? 'flex-end' : 'stretch' }]}>
      <Animated.View entering={FadeInUp.duration(220)} exiting={FadeOutUp.duration(180)} style={{ width: desktop ? 360 : undefined }}>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={`${conversation.showName}, ${text}`}
          onPress={open}
          style={[styles.card, { backgroundColor: t.surface, boxShadow: t.shadow, borderColor: t.line }]}
        >
          <ProductAvatar
            group={group}
            id={conversation.groupID || conversation.userID || conversation.conversationID}
            title={conversation.showName}
            uri={conversation.faceURL}
            size={40}
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={{ color: t.text, fontSize: 15, fontWeight: '600' }}>{conversation.showName}</Text>
            <Text numberOfLines={2} style={{ color: t.text2, fontSize: 14, lineHeight: 19, marginTop: 1 }}>{text}</Text>
          </View>
        </Pressable>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  layer: { position: 'absolute', left: 8, right: 8, zIndex: 900, elevation: 900 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 18,
    borderWidth: StyleSheet.hairlineWidth,
  },
})
