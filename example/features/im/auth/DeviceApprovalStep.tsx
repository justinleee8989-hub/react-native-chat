import React, { useCallback, useState } from 'react'
import { cancelDeviceApproval, finishDeviceApproval, resetDeviceApproval, restoreDeviceApproval, useOpenIM } from '../application/store'
import type { Session } from '../domain/types'
import { useT } from '../i18n'
import EncryptionPairingReceive from '../profile/EncryptionPairingReceive'
import { errorMessage } from '../shared/error-message'
import { useTask } from '../shared/useTask'
import { AuthButton, AuthField, AuthLink, AuthNotice, AuthPage } from './AuthForm'
import { DeviceApprovalReset } from './DeviceApprovalReset'

/** Each way in has its own page; back steps from the reset to the recovery code to pairing. */
type View = 'pair' | 'recovery' | 'reset'
const previous: Record<View, View | undefined> = { pair: undefined, recovery: 'pair', reset: 'recovery' }

/**
 * The login page's step for a new device of an account that has encryption on elsewhere: the
 * password was right, and the account's other device is still signed in until this one goes on.
 * That device lets this one in (it types the check code shown here), or the recovery code does,
 * or, with both lost, a reset of the account's keys; each then takes the IM token, which signs it
 * out. There is no going on without: this device could not read or send anything.
 */
export function DeviceApprovalStep ({ session, covered }: { session: Session, covered: boolean }) {
  const tr = useT()
  const state = useOpenIM('busy', 'config', 'error')
  const [view, setView] = useState<View>('pair')
  const [code, setCode] = useState('')
  // Let in: only the IM token is left, which a failure here retries on its own.
  const [goingOn, setGoingOn] = useState(false)
  const goOn = useCallback(() => {
    setGoingOn(true)
    void finishDeviceApproval()
  }, [])
  const task = useTask()
  const busy = state.busy || task.busy
  const notice = task.error || (state.error ? errorMessage(state.error, tr) : '')
  const restore = () => {
    if (busy || !code.trim())
      return
    void task.run(async current => {
      await restoreDeviceApproval(code)
      if (current())
        setGoingOn(true)
    })
  }
  const reset = (email: string, verifyCode: string) => {
    void task.run(async current => {
      await resetDeviceApproval(email, verifyCode)
      if (current())
        setGoingOn(true)
    })
  }
  const before = goingOn ? undefined : previous[view]
  const back = <AuthLink title={tr('common.back')} disabled={busy} onPress={before ? () => setView(before) : cancelDeviceApproval} />
  if (goingOn)
    return (
      <AuthPage title={tr('deviceApproval.title')} subtitle={tr(busy ? 'deviceApproval.goingOn' : 'deviceApproval.goOnFailed')} mood={busy ? 'busy' : 'error'} typed={0} covered={covered} end={back}>
        {!!notice && <AuthNotice error>{notice}</AuthNotice>}
        <AuthButton title={tr('deviceApproval.goOn')} busy={busy} onPress={goOn} />
      </AuthPage>
    )
  if (view === 'reset')
    return <DeviceApprovalReset baseURL={state.config.chat} busy={busy} notice={notice} covered={covered} end={back} run={task.run} onReset={reset} />
  if (view === 'recovery')
    return (
      <AuthPage title={tr('deviceApproval.title')} subtitle={tr('e2ee.useRecoveryCodeHint')} mood={busy ? 'busy' : notice ? 'error' : 'password'} typed={0} covered={covered} end={back}>
        <AuthField
          label={tr('e2ee.recoveryCode')}
          showLabel
          placeholder={tr('e2ee.recoveryCode')}
          password
          autoFocus
          autoCorrect={false}
          autoCapitalize='characters'
          value={code}
          onChangeText={setCode}
          editable={!busy}
          returnKeyType='go'
          onSubmitEditing={restore}
        />
        {!!notice && <AuthNotice error>{notice}</AuthNotice>}
        <AuthButton title={tr('e2ee.restore')} busy={busy} disabled={!code.trim()} onPress={restore} />
        <AuthLink title={tr('e2ee.resetLost')} disabled={busy} onPress={() => setView('reset')} />
      </AuthPage>
    )
  return (
    <AuthPage title={tr('deviceApproval.title')} bar brand={false} mood={busy ? 'busy' : 'idle'} typed={0} covered={covered} onBack={cancelDeviceApproval}>
      <EncryptionPairingReceive session={session} chatURL={state.config.chat} onComplete={goOn} signingIn />
      {!!notice && <AuthNotice error>{notice}</AuthNotice>}
      <AuthLink title={tr('e2ee.useRecoveryCode')} disabled={busy} onPress={() => setView('recovery')} />
    </AuthPage>
  )
}
