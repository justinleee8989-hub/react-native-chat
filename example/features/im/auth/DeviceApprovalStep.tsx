import React, { useCallback, useState } from 'react'
import { cancelDeviceApproval, finishDeviceApproval, restoreDeviceApproval, useOpenIM } from '../application/store'
import { platformID } from '../config'
import type { Session } from '../domain/types'
import { useT } from '../i18n'
import { platformNameKey } from '../profile/device-platforms'
import EncryptionPairingReceive from '../profile/EncryptionPairingReceive'
import { errorMessage } from '../shared/error-message'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { AuthButton, AuthField, AuthLink, AuthNotice, AuthPage } from './AuthForm'

/**
 * The login page's step for a new device of an account that has encryption on elsewhere: the
 * password was right, and the account's other device is still signed in until this one goes on.
 * That device lets this one in (it types the check code shown here), or the recovery code does,
 * or the user goes on without encryption; each then takes the IM token, which signs it out.
 */
export function DeviceApprovalStep ({ session, covered }: { session: Session, covered: boolean }) {
  const tr = useT()
  const state = useOpenIM()
  const [recovery, setRecovery] = useState(false)
  const [code, setCode] = useState('')
  const [skipping, setSkipping] = useState(false)
  // Let in (or skipping): only the IM token is left, which a failure here retries on its own.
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
  const back = <AuthLink title={tr('common.back')} disabled={busy} onPress={recovery && !goingOn ? () => setRecovery(false) : cancelDeviceApproval} />
  if (goingOn)
    return (
      <AuthPage title={tr('deviceApproval.title')} subtitle={tr(busy ? 'deviceApproval.goingOn' : 'deviceApproval.goOnFailed')} mood={busy ? 'busy' : 'error'} typed={0} covered={covered} end={back}>
        {!!notice && <AuthNotice error>{notice}</AuthNotice>}
        <AuthButton title={tr('deviceApproval.goOn')} busy={busy} onPress={goOn} />
      </AuthPage>
    )
  if (recovery)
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
      </AuthPage>
    )
  return (
    <AuthPage title={tr('deviceApproval.title')} subtitle={tr('deviceApproval.subtitle')} brand={false} mood={busy ? 'busy' : 'idle'} typed={0} covered={covered} end={back}>
      <EncryptionPairingReceive session={session} chatURL={state.config.chat} onComplete={goOn} signingIn />
      {!!notice && <AuthNotice error>{notice}</AuthNotice>}
      <AuthLink title={tr('e2ee.useRecoveryCode')} disabled={busy} onPress={() => setRecovery(true)} />
      <AuthLink title={tr('deviceApproval.skip')} disabled={busy} onPress={() => setSkipping(true)} />
      {skipping && (
        <Confirm
          title={tr('deviceApproval.skipTitle')}
          message={tr('deviceApproval.skipMessage', { device: tr(platformNameKey(platformID)) })}
          confirmLabel={tr('deviceApproval.skipConfirm')}
          busy={state.busy}
          onCancel={() => setSkipping(false)}
          onConfirm={() => {
            setSkipping(false)
            goOn()
          }}
        />
      )}
    </AuthPage>
  )
}
