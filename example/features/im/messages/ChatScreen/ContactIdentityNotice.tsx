import React, { useCallback, useEffect, useSyncExternalStore } from 'react'
import { Pressable, Text } from 'react-native'
import { Link } from 'expo-router'
import { useOpenIM } from '../../application/store'
import { contactSecurityKey, contactSecurityWarning, subscribeContactSecurity } from '../../e2ee/contact-security'
import { useT } from '../../i18n'
import { checkContactIdentity } from '../../infrastructure/e2ee/contact-safety'
import { useProductTheme } from '../../ui/theme'
import { NoticeCard } from './NoticeCard'
import { styles } from './styles'

export default function ContactIdentityNotice ({ conversationID }: { conversationID: string }) {
  const { session, config, conversations } = useOpenIM('session', 'config', 'conversations')
  const peerID = conversations.find(item => item.conversationID === conversationID)?.userID ?? ''
  const key = contactSecurityKey({ baseURL: config.chat, session: { userID: session?.userID ?? '' } }, peerID)
  const subscribe = useCallback((listener: () => void) => subscribeContactSecurity(key, listener), [key])
  const snapshot = useCallback(() => contactSecurityWarning(key), [key])
  const warning = useSyncExternalStore(subscribe, snapshot, snapshot)
  // A change found by the check shows here without visiting 安全码 (`checkContactIdentity`).
  useEffect(() => {
    if (session && peerID)
      checkContactIdentity({ session, baseURL: config.chat }, peerID)
  }, [session, config.chat, peerID])
  const tr = useT()
  const theme = useProductTheme()
  if (!session || !peerID || !warning)
    return null
  const verifiedChanged = warning === 'verifiedChanged'
  return (
    <Link href={{ pathname: '/chats/security-check/[id]', params: { id: peerID } }} asChild>
      <Pressable>
        <NoticeCard failure={verifiedChanged}>
          <Text
            accessibilityRole={verifiedChanged ? 'alert' : undefined}
            accessibilityLiveRegion='polite'
            style={[styles.noticeText, { color: verifiedChanged ? theme.danger : theme.text2 }]}
          >
            {tr('e2ee.safetyChanged')}
          </Text>
        </NoticeCard>
      </Pressable>
    </Link>
  )
}
