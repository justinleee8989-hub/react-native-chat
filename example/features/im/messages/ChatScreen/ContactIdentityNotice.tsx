import React, { useCallback, useEffect, useSyncExternalStore } from 'react'
import { Pressable, Text } from 'react-native'
import { Link } from 'expo-router'
import { captureOpenIMSession, useOpenIM } from '../../application/store'
import { contactSecurityKey, contactSecurityWarning, subscribeContactSecurity } from '../../e2ee/contact-security'
import { useT } from '../../i18n'
import { loadContactSafety } from '../../infrastructure/e2ee/contact-safety'
import { useProductTheme } from '../../ui/theme'
import { NoticeCard } from './NoticeCard'
import { styles } from './styles'

/** When each contact's key was last compared on opening their chat: at most every 10 minutes. */
const checked = new Map<string, number>()
const checkInterval = 10 * 60_000
/** Forgets when contacts were compared (tests). */
export function forgetContactChecks () {
  checked.clear()
}

export default function ContactIdentityNotice ({ conversationID }: { conversationID: string }) {
  const { session, config, conversations } = useOpenIM('session', 'config', 'conversations')
  const peerID = conversations.find(item => item.conversationID === conversationID)?.userID ?? ''
  const key = contactSecurityKey({ baseURL: config.chat, session: { userID: session?.userID ?? '' } }, peerID)
  const subscribe = useCallback((listener: () => void) => subscribeContactSecurity(key, listener), [key])
  const snapshot = useCallback(() => contactSecurityWarning(key), [key])
  const warning = useSyncExternalStore(subscribe, snapshot, snapshot)
  // Opening a one-to-one chat compares the contact's account key with the one this device recorded
  // (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-6): a change shows here without visiting 安全码.
  useEffect(() => {
    if (!session || !peerID || Date.now() - (checked.get(key) ?? 0) < checkInterval)
      return
    checked.set(key, Date.now())
    const sessionCurrent = captureOpenIMSession(session.userID)
    void loadContactSafety({ session, baseURL: config.chat, current: sessionCurrent }, peerID).catch(() => {
      checked.delete(key)
    })
  }, [session, config.chat, peerID, key])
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
