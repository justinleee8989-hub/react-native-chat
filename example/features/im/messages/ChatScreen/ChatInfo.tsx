import React, { useCallback, useState } from 'react'
import { Platform, useWindowDimensions, View } from 'react-native'
import { useRouter } from 'expo-router'
import { ConversationInfoPanel } from '../../conversations/ConversationSettingsScreen'
import { useProductLayout } from '../../ui/preferences'
import { useProductTheme } from '../../ui/theme'
import { styles } from './styles'

// The narrowest window that shows the chat's info beside the chat: the rail, the chat list and the
// panel take 772px, and the chat keeps about 400.
const INFO_BESIDE_MIN_WIDTH = 1180

/**
 * A chat's info. On a desktop (the web and Mac apps) wide enough to keep the chat readable beside
 * it, it opens in a panel beside the chat, which stays in view (`ChatWithInfo`); elsewhere it is a
 * page of its own.
 */
export function useChatInfo (id: string) {
  const router = useRouter()
  const { desktop } = useProductLayout()
  const { width } = useWindowDimensions()
  const desktopWeb = desktop && Platform.OS === 'web'
  const beside = desktopWeb && width >= INFO_BESIDE_MIN_WIDTH
  const [open, setOpen] = useState(false)
  const toggle = useCallback(() => {
    if (beside)
      setOpen(shown => !shown)
    else
      router.push(`/chats/conversation/${encodeURIComponent(id)}`)
  }, [beside, id, router])
  const close = useCallback(() => setOpen(false), [])
  return { id, desktopWeb, shown: beside && open, toggle, close }
}

/** The chat, with its info beside it while that is open (`useChatInfo`). */
export function ChatWithInfo ({ info, children }: { info: ReturnType<typeof useChatInfo>, children: React.ReactElement }) {
  const t = useProductTheme()
  if (!info.desktopWeb)
    return children
  // Always in this row on a desktop, so opening the panel (or the window narrowing) does not mount
  // the chat again.
  return (
    <View style={styles.withInfo}>
      {children}
      {info.shown && (
        <View style={[styles.info, { borderColor: t.line }]}>
          <ConversationInfoPanel id={info.id} onClose={info.close} />
        </View>
      )}
    </View>
  )
}
