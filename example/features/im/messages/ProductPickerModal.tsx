import React from 'react'
import { KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useT } from '../i18n'
import { useProductLayout } from '../ui/preferences'
import { ProductHeader } from '../ui/primitives'
import { ProductModal, useProductOverlayBounds } from '../ui/ProductModal'
import { useProductTheme } from '../ui/theme'

export function ProductPickerModal ({
  title,
  onClose,
  busy,
  children,
}: React.PropsWithChildren<{
  title: string
  onClose: () => void
  busy?: boolean
}>) {
  const close = () => {
    if (!busy)
      onClose()
  }
  // Android's back key, while a field in the sheet is being typed into, only ends the typing: the
  // sheet and what was typed into it (a place's name and coordinates) stay. The next back closes
  // the sheet. Asked of the focused field, not of `Keyboard`: the sheet is a window of its own,
  // whose keyboard the app's keyboard events do not report.
  const back = () => {
    const field = TextInput.State.currentlyFocusedInput()
    if (field) {
      field.blur()
      return
    }
    close()
  }
  return (
    <ProductModal onRequestClose={back}>
      <PickerFrame title={title} busy={busy} close={close}>{children}</PickerFrame>
    </ProductModal>
  )
}

/** Inside the modal, so it reads the modal's own insets: a chat it opens from has no top inset. */
function PickerFrame ({ title, busy, close, children }: React.PropsWithChildren<{ title: string, busy?: boolean, close: () => void }>) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const bounds = useProductOverlayBounds()
  const insets = useSafeAreaInsets()
  return (
    <KeyboardAvoidingView
      enabled={Platform.OS === 'ios'}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1 }}
    >
      <View
        onAccessibilityEscape={close}
        style={{
          flex: 1,
          backgroundColor: t.scrim,
          alignItems: 'center',
          justifyContent: desktop ? 'center' : 'flex-end',
          paddingTop: desktop ? 24 : insets.top + 28,
          paddingBottom: desktop ? 24 : 0,
        }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: desktop ? 480 : undefined,
            height: desktop ? Math.min(640, bounds.height - 48) : '100%',
            backgroundColor: t.bg,
            boxShadow: desktop ? t.shadow : undefined,
            borderRadius: desktop ? 18 : 0,
            borderTopLeftRadius: desktop ? 18 : 20,
            borderTopRightRadius: desktop ? 18 : 20,
            borderBottomLeftRadius: desktop ? 18 : 0,
            borderBottomRightRadius: desktop ? 18 : 0,
            overflow: 'hidden',
          }}
        >
          <ProductHeader
            title={title}
            backgroundColor={t.bg}
            right={
              <Pressable
                accessibilityRole='button'
                disabled={busy}
                onPress={close}
                style={{ padding: 12 }}
              >
                <Text style={{ fontSize: 17, color: t.accent }}>{tr('common.cancel')}</Text>
              </Pressable>
            }
          />
          {children}
        </View>
      </View>
    </KeyboardAvoidingView>
  )
}
