import React, { useState } from 'react'
import { useT } from '../i18n'
import { useResetCode } from '../profile/encryption/useResetCode'
import { Confirm } from '../shared/shared'
import { AuthButton, AuthField, AuthLink, AuthNotice, AuthPage } from './AuthForm'

/**
 * The approval step's last way in, with the recovery code and every other device lost: new keys for
 * the account after a code sent to its email. The sign-in form's look of what the settings page
 * shows as profile/encryption/Reset. Sending and resetting run in the step's own task, so the step's
 * back link waits for them and their failures are said where the step says its own.
 */
export function DeviceApprovalReset ({ baseURL, busy, notice, covered, end, run, onReset }: {
  baseURL: string
  busy: boolean
  notice: string
  covered: boolean
  end: React.ReactNode
  run: (work: (current: () => boolean) => Promise<void>) => Promise<void>
  onReset: (email: string, code: string) => void
}) {
  const tr = useT()
  const form = useResetCode(baseURL)
  const [confirming, setConfirming] = useState(false)
  const sendTitle = form.cooldown ? tr('auth.resendIn', { seconds: form.cooldown }) : tr('auth.sendCode')
  return (
    <AuthPage title={tr('e2ee.resetAccount')} subtitle={tr('e2ee.resetAccountWarning')} mood={busy ? 'busy' : notice ? 'error' : 'email'} typed={form.email.length} covered={covered} end={end}>
      {!form.emailEnabled && <AuthNotice>{tr('auth.emailServiceOff')}</AuthNotice>}
      <AuthField
        label={tr('auth.email')}
        showLabel
        placeholder={tr('auth.email')}
        keyboardType='email-address'
        autoComplete='email'
        value={form.email}
        onChangeText={form.setEmail}
        editable={!busy}
      />
      <AuthField
        label={tr('auth.emailCode')}
        showLabel
        placeholder={tr('auth.emailCode')}
        keyboardType='number-pad'
        autoComplete='one-time-code'
        value={form.code}
        onChangeText={form.setCode}
        editable={!busy}
        trailing={<AuthLink accessibilityLabel={sendTitle} title={sendTitle} disabled={busy || !form.canSend} onPress={() => void run(form.send)} />}
      />
      {notice ? <AuthNotice error>{notice}</AuthNotice> : form.sent && <AuthNotice>{tr('e2ee.resetCodeSent')}</AuthNotice>}
      <AuthButton title={tr('e2ee.resetAccount')} busy={busy} disabled={!form.canReset} onPress={() => setConfirming(true)} />
      {confirming && (
        <Confirm
          title={tr('e2ee.resetAccount')}
          message={tr('e2ee.resetAccountWarning')}
          confirmLabel={tr('e2ee.confirmReset')}
          busy={busy}
          onCancel={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false)
            onReset(form.email.trim(), form.code.trim())
          }}
        />
      )}
    </AuthPage>
  )
}
