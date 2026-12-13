import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { IMessage, InputToolbarProps } from '@kesha-antonov/react-native-chat'
import { type MessageKey, type Translate, useT } from '../../i18n'
import { isProductError } from '../../shared/product-error'
import type { useProductChatTheme } from '../../ui/ProductChatTheme'
import { ProductButton } from '../../ui/ProductControls'
import { ProductIcon } from '../../ui/ProductIcon'
import { useProductTheme } from '../../ui/theme'
import { ProductInputToolbar } from '../ProductInputToolbar'

const ACCESS_PENDING: MessageKey = 'access.syncing'

/** The composer, or why this user cannot send here; while access is still syncing, a disabled composer. */
/**
 * The chat's last store error, unless it only says this device has no encryption yet: the setup
 * prompt in place of the composer already says that.
 */
export function chatStoreError (error: unknown, encryptionOff: boolean) {
  return encryptionOff && isProductError(error) && error.key === 'e2ee.deviceSetupRequired' ? '' : error
}

export function renderChatInputToolbar ({ accessNotice, encryptionOff = false, onSetUpEncryption, selfID, savingEdit = false, theme, tr }: {
  accessNotice: MessageKey | ''
  /** An edit is being saved: the send button turns into a spinner. */
  savingEdit?: boolean
  /** This device has no encryption identity yet: the composer becomes a prompt to set it up. */
  encryptionOff?: boolean
  onSetUpEncryption?: () => void
  tr: Translate
  selfID?: string
  theme: ReturnType<typeof useProductChatTheme>
}) {
  return (props: InputToolbarProps<IMessage>) =>
    encryptionOff && onSetUpEncryption && !(accessNotice && accessNotice !== ACCESS_PENDING) ? (
      <EncryptionSetupPrompt onPress={onSetUpEncryption} />
    ) : accessNotice && accessNotice !== ACCESS_PENDING ? (
      <View style={{ minHeight: 56, padding: 12, justifyContent: 'center' }}>
        <Text style={{ textAlign: 'center', color: theme.colors.dayPillText, fontSize: 14 }}>
          {tr(accessNotice)}
        </Text>
      </View>
    ) : (
      <ProductInputToolbar {...props} selfID={selfID} accessPending={accessNotice === ACCESS_PENDING} savingEdit={savingEdit} />
    )
}

function EncryptionSetupPrompt ({ onPress }: { onPress: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, paddingHorizontal: 16, backgroundColor: t.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }}>
      <View style={{ width: 36, height: 36, borderRadius: 10, backgroundColor: t.dangerWeak, alignItems: 'center', justifyContent: 'center' }}>
        <ProductIcon name='shieldAlert' size={20} color={t.danger} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: t.text, fontSize: 15, lineHeight: 21, fontWeight: '600' }}>{tr('e2ee.statusOff')}</Text>
        <Text style={{ color: t.text2, fontSize: 13, lineHeight: 18 }}>{tr('e2ee.composerOffHint')}</Text>
      </View>
      <ProductButton compact title={tr('e2ee.setUp')} onPress={onPress} />
    </View>
  )
}
