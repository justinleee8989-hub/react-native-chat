import React, { useEffect, useState } from 'react'
import { Text, TextInput, View } from 'react-native'
import { platformID } from '../config'
import { useT } from '../i18n'
import { type AccountCodeUse, sendAccountCode } from '../infrastructure/openim/account-settings-api'
import { ProductButton, ProductCard, ProductRow } from '../ui/primitives'
import { useProductTheme } from '../ui/theme'

const resendSeconds = 60

/**
 * The account's email with a button that sends it a code (again after a minute), and the field
 * the code is typed into. `run` is the page's task, which shows a failure to send.
 */
export function EmailCodeCard ({ chatURL, email, usedFor, code, onCode, busy, run }: {
  chatURL: string
  email: string
  usedFor: AccountCodeUse
  code: string
  onCode: (code: string) => void
  busy: boolean
  run: (work: (current: () => boolean) => Promise<void>) => Promise<unknown>
}) {
  const tr = useT()
  const t = useProductTheme()
  const [wait, setWait] = useState(0)
  useEffect(() => {
    if (!wait)
      return
    const timer = setTimeout(() => setWait(value => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timer)
  }, [wait])
  return (
    <ProductCard>
      <ProductRow
        title={email || tr('deleteAccount.noEmail')}
        subtitle={tr('deleteAccount.codeTo')}
        // One line, so the row keeps its height when the button turns into a countdown.
        titleLines={1}
        chevron={false}
        trailingInteractive
        trailing={
          <ProductButton
            compact
            variant='soft'
            title={wait ? tr('deleteAccount.resendIn', { seconds: wait }) : tr('deleteAccount.sendCode')}
            disabled={!email || wait > 0 || busy}
            onPress={() => {
              void run(async current => {
                await sendAccountCode(chatURL, email, usedFor, platformID)
                if (current())
                  setWait(resendSeconds)
              })
            }}
          />
        }
      />
      <View style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 4 }}>
        <Text style={{ color: t.text2, fontSize: 13 }}>{tr('deleteAccount.code')}</Text>
        <TextInput
          accessibilityLabel={tr('deleteAccount.code')}
          value={code}
          onChangeText={value => onCode(value.replace(/\D/g, '').slice(0, 6))}
          keyboardType='number-pad'
          maxLength={6}
          placeholder={tr('deleteAccount.codePlaceholder')}
          placeholderTextColor={t.text3}
          style={{ color: t.text, fontSize: 17, padding: 0, letterSpacing: 2 }}
        />
      </View>
    </ProductCard>
  )
}
