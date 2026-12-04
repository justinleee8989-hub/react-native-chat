import React, { useState } from 'react'
import { ProductHint, SettingField } from '../../groups/group-ui'
import { useT } from '../../i18n'
import { Confirm } from '../../shared/shared'
import { useTask } from '../../shared/useTask'
import { ProductButton, ProductCard, ProductRow } from '../../ui/primitives'
import { ProductInset, ProductSection } from '../../ui/ProductPage'
import { EncryptionExpand } from '../encryption-ui'
import { useResetCode } from './useResetCode'

/** The last way back when the recovery code and every device are lost: new account keys after a
 * code sent to the account's own email (group-key design §12.2). The sign-in's approval step has
 * its own look of the same (auth/DeviceApprovalReset). */
export default function Reset ({ baseURL, disabled, onReset }: { baseURL: string, disabled: boolean, onReset: (email: string, code: string) => Promise<void> }) {
  const tr = useT()
  // Sending a code and resetting fail separately: a send error stays beside the send button.
  const sending = useTask()
  const resetting = useTask()
  const [open, setOpen] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const form = useResetCode(baseURL)
  const blocked = disabled || sending.busy || resetting.busy
  const reset = () => {
    void resetting.run(async current => {
      await onReset(form.email.trim(), form.code.trim())
      if (current()) {
        setConfirming(false)
        form.setCode('')
      }
    })
  }
  return (
    <>
      <ProductSection>{tr('e2ee.resetAccount')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <ProductRow title={tr('e2ee.resetLost')} chevron={false} onPress={() => setOpen(value => !value)} trailing={<EncryptionExpand open={open} />} />
        </ProductCard>
      </ProductInset>
      {open && (
        <>
          <ProductHint>{tr('e2ee.resetAccountWarning')}</ProductHint>
          <ProductInset>
            <ProductCard>
              <SettingField
                editable={!blocked}
                accessibilityLabel={tr('auth.email')}
                placeholder={tr('auth.email')}
                value={form.email}
                onChangeText={form.setEmail}
                autoCorrect={false}
                autoCapitalize='none'
                keyboardType='email-address'
              />
              <SettingField
                editable={!blocked}
                accessibilityLabel={tr('auth.emailCode')}
                placeholder={tr('auth.emailCode')}
                value={form.code}
                onChangeText={form.setCode}
                autoCorrect={false}
                keyboardType='number-pad'
                autoComplete='one-time-code'
              />
            </ProductCard>
            <ProductButton
              title={form.cooldown ? tr('auth.resendIn', { seconds: form.cooldown }) : tr('auth.sendCode')}
              disabled={blocked || !form.canSend}
              onPress={() => void sending.run(form.send)}
            />
            <ProductButton title={tr('e2ee.resetAccount')} disabled={blocked || !form.canReset} onPress={() => setConfirming(true)} />
          </ProductInset>
          {!form.emailEnabled && <ProductHint>{tr('auth.emailServiceOff')}</ProductHint>}
          {form.sent && !sending.error && <ProductHint>{tr('e2ee.resetCodeSent')}</ProductHint>}
          {!!sending.error && <ProductHint error>{sending.error}</ProductHint>}
        </>
      )}
      {confirming && (
        <Confirm
          title={tr('e2ee.resetAccount')}
          message={tr('e2ee.resetAccountWarning')}
          confirmLabel={tr('e2ee.confirmReset')}
          busy={blocked}
          error={resetting.error}
          onCancel={() => setConfirming(false)}
          onConfirm={reset}
        />
      )}
    </>
  )
}
