import React from 'react'
import { KeyboardAvoidingView, Platform, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useT } from '../../i18n'
import { ProductToast } from '../../shared/ProductToast'
import { useProductLayout } from '../../ui/preferences'
import { ProductHeader } from '../../ui/primitives'
import { useProductColors as useChatListColors, useProductTheme } from '../../ui/theme'
import { type AuthMood, AuthMascot } from './Mascot'
import { styles } from './styles'

export function AuthPage ({
  title,
  subtitle,
  children,
  brand = true,
  mood,
  typed,
  covered,
  end,
  onBack,
  bar = false,
}: React.PropsWithChildren<{
  title: string
  /** Under the large title; not shown with `bar`. */
  subtitle?: string
  brand?: boolean
  /** What the form is doing, for the sprite in the brand mark to act out. */
  mood?: AuthMood
  /** The email's length, for the sprite to follow as it is typed. */
  typed?: number
  /** Another page is over this one: the sprite holds still. */
  covered?: boolean
  /** Below the form, at the bottom of a phone's screen: the way to another page. */
  end?: React.ReactNode
  onBack?: () => void
  /** The title in the header bar instead of large above the form: for a page whose content needs the room. */
  bar?: boolean
}>) {
  const tr = useT()
  const colors = useChatListColors()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  // A bar page is laid out like the app's own pages: cards on the grey ground.
  const background = bar ? t.bg : t.page
  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: background }]}>
      {(onBack || bar) && (
        <View style={{ width: '100%', maxWidth: desktop ? 440 : undefined, alignSelf: 'center' }}>
          <ProductHeader detail title={bar ? title : ''} onBack={onBack} backgroundColor={background} />
        </View>
      )}
      <KeyboardAvoidingView
        style={styles.safe}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps='handled'
          contentContainerStyle={[styles.page, { paddingTop: brand ? (desktop ? 72 : 28) : 8 }]}
        >
          <View style={styles.form}>
            {brand && <AuthMascot mood={mood} typed={typed} paused={covered} />}
            {!bar && <Text style={[styles.title, { color: colors.name }]}>{title}</Text>}
            {!bar && <Text style={[styles.subtitle, { color: colors.message }]}>{subtitle}</Text>}
            <View style={styles.fields}>{children}</View>
            {!!end && (
              <>
                <View style={desktop ? { height: 24 } : styles.endSpacer} />
                {end}
              </>
            )}
            {brand && (
              <Text style={[styles.footer, { color: t.text3 }]}>{tr('auth.footer')}</Text>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <ProductToast />
    </SafeAreaView>
  )
}
