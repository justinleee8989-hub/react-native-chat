import React, { useMemo, useState } from 'react'
import { createAccountService, emailVerificationEnabled as emailEnabled, isValidEmail } from '../../auth/account-api'
import { platformID } from '../../config'
import { ProductHint, SettingField } from '../../groups/group-ui'
import { useT } from '../../i18n'
import { Confirm } from '../../shared/shared'
import { useResendCooldown } from '../../shared/useResendCooldown'
import { useTask } from '../../shared/useTask'
import { ProductButton, ProductCard, ProductRow } from '../../ui/primitives'
import { ProductInset, ProductSection } from '../../ui/ProductPage'
import { EncryptionExpand } from '../encryption-ui'

/** The last way back when the recovery code and every device are lost: new account keys after a
 * code sent to the account's own email (group-key design §12.2). */
export default function Reset ({ baseURL, disabled, onReset }: { baseURL: string, disabled: boolean, onReset: (email: string, code: string) => Promise<void> }) {
  const tr = useT()
  // Sending a code and resetting fail separately: a send error stays beside the send button.
  const sending = useTask()
  const resetting = useTask()
  const [open, setOpen] = useState(false)
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const { cooldown, start: startCooldown } = useResendCooldown()
  const [confirming, setConfirming] = useState(false)
  const service = useMemo(() => createAccountService(baseURL, platformID, emailEnabled), [baseURL])
  const blocked = disabled || sending.busy || resetting.busy
  const validEmail = isValidEmail(email)
  const send = () => {
    void sending.run(async current => {
      await service.sendCode(email.trim(), 'encryptionReset', '')
      if (current()) {
        setSent(true)
        startCooldown()
      }
    })
  }
  const reset = () => {
    void resetting.run(async current => {
      await onReset(email.trim(), code.trim())
      if (current()) {
        setConfirming(false)
        setCode('')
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
                value={email}
                onChangeText={setEmail}
                autoCorrect={false}
                autoCapitalize='none'
                keyboardType='email-address'
              />
              <SettingField
                editable={!blocked}
                accessibilityLabel={tr('auth.emailCode')}
                placeholder={tr('auth.emailCode')}
                value={code}
                onChangeText={setCode}
                autoCorrect={false}
                keyboardType='number-pad'
                autoComplete='one-time-code'
              />
            </ProductCard>
            <ProductButton
              title={cooldown ? tr('auth.resendIn', { seconds: cooldown }) : tr('auth.sendCode')}
              disabled={blocked || !emailEnabled || !validEmail || cooldown > 0}
              onPress={send}
            />
            <ProductButton title={tr('e2ee.resetAccount')} disabled={blocked || !validEmail || !code.trim()} onPress={() => setConfirming(true)} />
          </ProductInset>
          {!emailEnabled && <ProductHint>{tr('auth.emailServiceOff')}</ProductHint>}
          {sent && !sending.error && <ProductHint>{tr('e2ee.resetCodeSent')}</ProductHint>}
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
