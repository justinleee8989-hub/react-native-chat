import React from 'react'
import { Text } from 'react-native'
import { useT } from '../../i18n'
import { ProductPressable as Pressable } from '../../ui/ProductPressable'
import { useProductTheme } from '../../ui/theme'
import ContactIdentityNotice from './ContactIdentityNotice'
import { NoticeCard } from './NoticeCard'
import { styles } from './styles'

/** A retry on a notice's card: the accent-colored text button the app's pages use. */
function Retry ({ title, onPress }: { title: string, onPress: () => void }) {
  const t = useProductTheme()
  return (
    <Pressable accessibilityRole='button' accessibilityLabel={title} onPress={onPress} style={{ paddingTop: 8, alignSelf: 'flex-start' }}>
      <Text style={{ color: t.accent, fontWeight: '500' }}>{title}</Text>
    </Pressable>
  )
}

function Failure ({ text, retry, onRetry }: { text: string, retry?: string, onRetry?: () => void }) {
  const t = useProductTheme()
  return (
    <NoticeCard failure>
      <Text accessibilityRole='alert' style={[styles.noticeText, { color: t.danger }]}>{text}</Text>
      {!!retry && !!onRetry && <Retry title={retry} onPress={onRetry} />}
    </NoticeCard>
  )
}

/**
 * The alerts above the message list: the chat's encryption and the contact's identity, access,
 * the last action, the draft, the store, locating.
 */
export function ChatNotices ({
  conversationID,
  accessError,
  onRetryAccess,
  taskError,
  draftError,
  onRetryDraft,
  storeError,
  locating,
}: {
  conversationID: string
  accessError?: string
  onRetryAccess: () => void
  taskError?: string
  draftError: boolean
  onRetryDraft: () => void
  storeError?: string
  locating: boolean
}) {
  const tr = useT()
  const t = useProductTheme()
  return (
    <>
      <ContactIdentityNotice conversationID={conversationID} />
      {!!accessError && <Failure text={accessError} retry={tr('access.retry')} onRetry={onRetryAccess} />}
      {!!taskError && <Failure text={taskError} />}
      {draftError && <Failure text={tr('composer.draftRestoreKept')} retry={tr('composer.retryDraft')} onRetry={onRetryDraft} />}
      {!!storeError && <Failure text={storeError} />}
      {locating && (
        <NoticeCard>
          <Text accessibilityRole='text' style={[styles.noticeText, { color: t.text2 }]}>{tr('chat.locating')}</Text>
        </NoticeCard>
      )}
    </>
  )
}
