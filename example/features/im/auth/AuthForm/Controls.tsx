import React from 'react'
import { ActivityIndicator, Pressable, Text, View } from 'react-native'
import { useT } from '../../i18n'
import { ProductIcon } from '../../ui/ProductIcon'
import { useProductColors as useChatListColors, useProductTheme } from '../../ui/theme'
import { styles } from './styles'

export function AuthButton ({
  title,
  onPress,
  disabled,
  busy,
  secondary = false,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  busy?: boolean
  secondary?: boolean
}) {
  const colors = useChatListColors()
  return (
    <Pressable
      accessibilityRole='button'
      // Named by its title: on Android a button whose busy state went back to false kept reading
      // "busy" as its whole description.
      accessibilityLabel={title}
      accessibilityState={{ disabled: disabled || busy, busy: !!busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: secondary ? colors.selectedRow : colors.badge,
          opacity: disabled || busy ? 0.38 : pressed ? 0.9 : 1,
        },
      ]}
    >
      {busy && <ActivityIndicator color={secondary ? colors.attachment : '#fff'} />}
      <Text style={[styles.buttonText, { color: secondary ? colors.attachment : '#fff' }]}>
        {title}
      </Text>
    </Pressable>
  )
}

export function AuthLink ({
  title,
  onPress,
  disabled,
  accessibilityLabel,
  trailing = false,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  accessibilityLabel?: string
  /** Set off at the end of the field above it (忘记密码？ under the password). */
  trailing?: boolean
}) {
  const colors = useChatListColors()
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={accessibilityLabel}
      disabled={disabled}
      onPress={onPress}
      style={[styles.link, trailing && styles.linkTrailing]}
    >
      <Text
        style={{
          color: colors.attachment,
          fontSize: 14,
          fontWeight: '500',
          opacity: disabled ? 0.38 : 1,
        }}
      >
        {title}
      </Text>
    </Pressable>
  )
}

/** A question with the link that answers it, on one centred line: 还没有账户？注册新账户. */
export function AuthPrompt ({ text, children }: React.PropsWithChildren<{ text: string }>) {
  const t = useProductTheme()
  return (
    <View style={styles.prompt}>
      <Text style={[styles.promptText, { color: t.text2 }]}>{text}</Text>
      {/* Several links (the accounts still signed in) are told apart by a dot between them. */}
      {React.Children.toArray(children).map((child, index) => (
        <React.Fragment key={index}>
          {index > 0 && <Text style={[styles.promptText, { color: t.text3 }]}>·</Text>}
          {child}
        </React.Fragment>
      ))}
    </View>
  )
}

/** A line under the fields; an error sits on a pale red card with a mark, so it is not missed. */
export function AuthNotice ({
  children,
  error = false,
}: React.PropsWithChildren<{ error?: boolean }>) {
  const colors = useChatListColors()
  const t = useProductTheme()
  const text = (
    <Text
      accessibilityRole={error ? 'alert' : undefined}
      accessibilityLiveRegion='polite'
      style={[styles.notice, error && styles.noticeText, { color: error ? colors.draft : colors.attachment }]}
    >
      {children}
    </Text>
  )
  if (!error)
    return text
  return (
    <View style={[styles.errorCard, { backgroundColor: t.dangerWeak }]}>
      {/* Only a mark: a screen reader says the text alone. */}
      <View
        accessibilityElementsHidden
        importantForAccessibility='no-hide-descendants'
        style={[styles.errorMark, { backgroundColor: t.danger }]}
      >
        <Text style={[styles.errorMarkText, { color: t.onAccent }]}>!</Text>
      </View>
      {text}
    </View>
  )
}

/**
 * 我已阅读并同意《用户协议》和《隐私政策》: a box to tick before an account is made; the two names
 * open the texts.
 */
export function AuthConsent ({
  checked,
  onChange,
  onOpen,
  disabled,
}: {
  checked: boolean
  onChange: (checked: boolean) => void
  onOpen: (doc: 'terms' | 'privacy') => void
  disabled?: boolean
}) {
  const tr = useT()
  const t = useProductTheme()
  const link = { color: t.accent, fontWeight: '500' as const }
  return (
    <View style={styles.consent}>
      <Pressable
        accessibilityRole='checkbox'
        accessibilityLabel={tr('auth.agreeLabel')}
        accessibilityState={{ checked, disabled }}
        disabled={disabled}
        hitSlop={10}
        onPress={() => onChange(!checked)}
        style={[styles.consentBox, { borderColor: checked ? t.accent : t.text3, backgroundColor: checked ? t.accent : undefined }]}
      >
        {checked && <ProductIcon name='check' size={14} color={t.onAccent} />}
      </Pressable>
      <Text style={[styles.consentText, { color: t.text2 }]} onPress={disabled ? undefined : () => onChange(!checked)}>
        {tr('auth.agreePrefix')}
        <Text accessibilityRole='link' style={link} onPress={() => onOpen('terms')}>{tr('auth.termsLink')}</Text>
        {tr('auth.agreeAnd')}
        <Text accessibilityRole='link' style={link} onPress={() => onOpen('privacy')}>{tr('auth.privacyLink')}</Text>
      </Text>
    </View>
  )
}
