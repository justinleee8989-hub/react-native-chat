import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Text } from 'react-native'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import { createPairingApprover, type PairingRequestState } from '../e2ee/pairing-approver'
import { useT } from '../i18n'
import { sendPairSignal } from '../infrastructure/e2ee/pairing-api'
import { client } from '../infrastructure/openim/client'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { useProductTheme } from '../ui/theme'
import { useEncryptionReadiness } from './encryption-readiness'
import { shortDeviceID } from './encryption-ui'
import { openPairingRequests } from './pairing-request-source'

/**
 * Mounted once for the whole signed-in app. Its readiness check turns encryption on right after
 * sign-in, so no screen has to ask for it. On a device with encryption on: when a new device of this account asks to turn encryption on,
 * offers to approve it here after both screens show the same check code. Scanning the new
 * device's QR code still works as before.
 */
export function PairingRequestPrompt () {
  const tr = useT()
  const t = useProductTheme()
  const { session, config } = useOpenIM()
  const ready = useEncryptionReadiness() === 'ready'
  const [state, setState] = useState<PairingRequestState>({ step: 'idle' })
  const approver = useRef<ReturnType<typeof createPairingApprover>>(undefined)
  const approve = useRef<(qr: string) => Promise<void>>(undefined)
  const task = useTask()
  // Keyed by the account, not the session object, which may be rebuilt on any render.
  const userID = session?.userID
  const sessionRef = useRef(session)
  useLayoutEffect(() => {
    sessionRef.current = session
  })
  useEffect(() => {
    const session = sessionRef.current
    if (!session || session.userID !== userID || !ready)
      return
    let alive = true
    const sessionCurrent = captureOpenIMSession(session.userID)
    const current = () => alive && sessionCurrent()
    const auth = { session, baseURL: config.chat, current }
    void openPairingRequests(session, config.chat, current).then(source => {
      if (!current())
        return
      approve.current = source.approve
      approver.current = createPairingApprover({
        userID: session.userID,
        deviceID: source.deviceID,
        server: config.chat,
        sha256: source.sha256,
        random: source.random,
        send: signal => sendPairSignal(auth, signal),
        subscribe: listener => client.on('onRecvCustomBusinessMessage', listener),
        onChange: next => {
          if (current())
            setState(next)
        },
      })
    }).catch(() => {})
    return () => {
      alive = false
      approver.current?.dispose()
      approver.current = undefined
      approve.current = undefined
      setState({ step: 'idle' })
    }
  }, [config.chat, ready, userID])
  const dismiss = () => approver.current?.dismiss()
  if (state.step === 'idle')
    return null
  if (state.step === 'invalid')
    return <Confirm danger={false} title={tr('e2ee.pairRequestTitle')} message={tr('e2ee.pairRequestInvalid')} busy={false} onConfirm={dismiss} onCancel={dismiss} />
  const device = shortDeviceID(state.deviceID)
  if (state.step === 'compare') {
    const { qr } = state
    return (
      <Confirm
        danger={false}
        title={tr('e2ee.pairRequestTitle')}
        message={tr('e2ee.pairRequestCompareHint')}
        confirmLabel={tr('e2ee.pairRequestApprove')}
        cancelLabel={tr('e2ee.pairRequestDecline')}
        busy={task.busy}
        error={task.error}
        onCancel={dismiss}
        onConfirm={() => void task.run(async () => {
          await approve.current?.(qr)
          dismiss()
        })}
      >
        <Text accessibilityLabel={`${tr('e2ee.pairCheckCode')} ${state.checkCode}`} style={{ textAlign: 'center', color: t.text, fontSize: 32, lineHeight: 40, fontWeight: '600', fontFamily: 'Menlo', letterSpacing: 2 }}>
          {state.checkCode}
        </Text>
      </Confirm>
    )
  }
  return (
    <Confirm
      danger={false}
      title={tr('e2ee.pairRequestTitle')}
      message={state.step === 'waiting' ? tr('e2ee.pairRequestWaiting') : tr('e2ee.pairRequestHint', { device })}
      confirmLabel={tr('e2ee.pairRequestCheck')}
      cancelLabel={tr('e2ee.pairRequestIgnore')}
      busy={state.step === 'waiting' || task.busy}
      error={task.error}
      onCancel={dismiss}
      onConfirm={() => void task.run(async () => approver.current?.check())}
    />
  )
}
