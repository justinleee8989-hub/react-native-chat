import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import { type ClosedPairingStep, codeDigits, createPairingApprover, isClosedPairingRequest, pairingCodeAttempts, type PairRequester, type PairingRequestState } from '../e2ee/pairing-approver'
import { pairingCodeLength } from '../e2ee/pairing-signal'
import { type MessageKey, useT } from '../i18n'
import { pairOfferDetails, sendPairSignal } from '../infrastructure/e2ee/pairing-api'
import { client } from '../infrastructure/openim/client'
import { ProductPromptField } from '../shared/ProductPromptField'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { useEncryptionReadiness } from './encryption-readiness'
import { shortDeviceID } from './encryption-ui'
import { openPairingRequests } from './pairing-request-source'

// What a closed request says; a new closed step without words here fails the type check.
const closedMessages: Record<ClosedPairingStep, MessageKey> = {
  invalid: 'e2ee.pairRequestInvalid',
  refused: 'e2ee.pairRequestRefused',
  declined: 'e2ee.pairRequestDeclined',
  withdrawn: 'e2ee.pairRequestWithdrawn',
}

/**
 * Mounted once for the whole signed-in app. Its readiness check turns encryption on right after
 * sign-in, so no screen has to ask for it. On a device with encryption on: when a new device of this account asks to turn encryption on,
 * offers to approve it here once the check code the new device shows is typed in. Scanning the new
 * device's QR code still works as before.
 */
export function PairingRequestPrompt () {
  const tr = useT()
  const { session, config } = useOpenIM('session', 'config')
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
        describe: (sessionID, deviceID) => pairOfferDetails(auth, sessionID, deviceID),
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
  if (isClosedPairingRequest(state))
    return <Confirm notice danger={false} title={tr('e2ee.pairRequestTitle')} message={tr(closedMessages[state.step])} busy={false} onConfirm={dismiss} onCancel={dismiss} />
  if (state.step === 'enter')
    return <PairingCodeEntry wrong={state.wrong} from={state.from} approver={approver} approve={approve} />
  return (
    <Confirm
      danger={false}
      title={tr('e2ee.pairRequestTitle')}
      message={state.step === 'waiting' ? tr('e2ee.pairRequestWaiting') : tr('e2ee.pairRequestHint')}
      confirmLabel={tr('e2ee.pairRequestCheck')}
      cancelLabel={tr('e2ee.pairRequestIgnore')}
      busy={state.step === 'waiting' || task.busy}
      error={task.error}
      onCancel={dismiss}
      onConfirm={() => void task.run(async () => approver.current?.check())}
    >
      <RequestingDevice deviceID={state.deviceID} from={state.from} />
    </Confirm>
  )
}

/**
 * Who is asking: the model and system the new device gives, then where the server saw the request
 * come from. Until the server answers, or if it kept nothing, the short device ID stands in.
 */
function RequestingDevice ({ deviceID, from }: { deviceID: string, from?: PairRequester }) {
  const tr = useT()
  const t = useProductTheme()
  const name = from?.model || from?.os || tr('e2ee.pairRequestUnknownDevice')
  // Under the model, as one line of its own: joined to a long model it was the part cut off.
  const system = from?.model ? from.os : undefined
  const place = [from?.location, from?.ip].filter(Boolean).join(' · ') || tr('e2ee.pairRequestDeviceID', { id: shortDeviceID(deviceID) })
  return (
    <View testID='pairing-request-device' style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14, padding: 12, borderRadius: 12, backgroundColor: t.bg }}>
      <View style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: t.accentWeak }}>
        <ProductIcon name='device' size={20} color={t.accent} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        {/* The model, the system and the place each get their room: cut short, they hide what tells devices apart. */}
        <Text numberOfLines={2} style={{ fontSize: 15, lineHeight: 21, fontWeight: '600', color: t.text }}>{name}</Text>
        {!!system && <Text numberOfLines={1} style={{ fontSize: 12.5, lineHeight: 18, color: t.text2 }}>{system}</Text>}
        <Text numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 18, color: t.text2 }}>{place}</Text>
      </View>
    </View>
  )
}

/** The field for the check code the new device shows; approves only when it is that code. */
function PairingCodeEntry ({ wrong, from, approver, approve }: {
  wrong: number
  from?: PairRequester
  approver: React.RefObject<ReturnType<typeof createPairingApprover> | undefined>
  approve: React.RefObject<((qr: string) => Promise<void>) | undefined>
}) {
  const tr = useT()
  const t = useProductTheme()
  const [code, setCode] = useState('')
  const task = useTask()
  const submit = () => {
    // Nothing to check until every digit is in; the field keeps what was typed.
    if (code.length < pairingCodeLength)
      return
    const qr = approver.current?.enter(code)
    setCode('')
    if (qr)
      void task.run(async () => {
        await approve.current?.(qr)
        approver.current?.dismiss()
      })
  }
  return (
    <Confirm
      danger={false}
      title={tr('e2ee.pairRequestEnterTitle')}
      message={tr('e2ee.pairRequestEnterHint', { device: from?.model || tr('e2ee.pairRequestNewDevice') })}
      confirmLabel={tr('e2ee.pairRequestApprove')}
      cancelLabel={tr('e2ee.pairRequestDecline')}
      busy={task.busy}
      error={task.error || (wrong ? tr('e2ee.pairRequestWrongCode', { left: pairingCodeAttempts - wrong }) : undefined)}
      onCancel={() => approver.current?.decline()}
      // Back (or swiping it away) is not saying the device is someone else's: it only sets it aside.
      onDismiss={() => approver.current?.dismiss()}
      onConfirm={submit}
    >
      <ProductPromptField
        testID='pairing-code-entry'
        placeholder={tr('e2ee.pairCheckCode')}
        value={code}
        onChangeText={value => setCode(codeDigits(value).slice(0, pairingCodeLength))}
        keyboardType='number-pad'
        maxLength={pairingCodeLength}
        // Typed off the new device's screen only: no one-time-code suggestions from messages, which
        // would let a code texted by whoever holds the new device be filled in with one tap.
        textContentType='none'
        autoComplete='off'
        autoCorrect={false}
        onSubmitEditing={submit}
        editable={!task.busy}
        style={{ height: 52, marginTop: 14, textAlign: 'center', fontSize: 24, fontWeight: '600', backgroundColor: t.bg }}
      />
    </Confirm>
  )
}
