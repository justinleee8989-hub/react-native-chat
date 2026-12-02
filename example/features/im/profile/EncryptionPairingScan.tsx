import React, { useCallback, useState } from 'react'
import { AppState, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { captureOpenIMSession } from '../application/store'
import { QRScanner } from '../contacts/QRScanner'
import { parsePairingQR } from '../e2ee/pairing-wire'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { getEncryptionSession } from '../infrastructure/openim/client'
import { ProductError } from '../shared/product-error'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import type { PairingProps } from './EncryptionPairingReceive'

export default function EncryptionPairingScan ({ session, chatURL, onComplete }: PairingProps) {
  const tr = useT()
  const task = useTask()
  const [active, setActive] = useState(false)
  const [target, setTarget] = useState<{ qr: string, deviceID: string }>()
  const [invalid, setInvalid] = useState(false)
  useFocusEffect(useCallback(() => {
    setActive(AppState.currentState === 'active')
    const subscription = AppState.addEventListener('change', state => {
      setActive(state === 'active')
      if (state !== 'active')
        setTarget(undefined)
    })
    return () => {
      setActive(false); setTarget(undefined); subscription.remove()
    }
  }, []))
  const scanned = (qr: string) => {
    if (target || !active)
      return
    try {
      const parsed = parsePairingQR(qr, session.userID, chatURL)
      setTarget({ qr, deviceID: parsed.deviceID })
      setInvalid(false)
    } catch {
      setInvalid(true)
    }
  }
  const approve = () => {
    if (!target || !active)
      return
    const selected = target
    void task.run(async current => {
      const sessionCurrent = captureOpenIMSession(session.userID)
      const foreground = () => current() && sessionCurrent() && AppState.currentState === 'active'
      const owner = await getEncryptionSession({ session, baseURL: chatURL, current: sessionCurrent })
      if (!foreground())
        throw new ProductError('session.signInFirst')
      await owner.actions.approvePairing(selected.qr, foreground)
      if (foreground()) {
        setTarget(undefined)
        onComplete()
      }
    })
  }
  return (
    <>
      <ProductHint>{tr('e2ee.pairScanHint')}</ProductHint>
      <View style={{ height: 320 }}>
        <QRScanner active={active && !target && !task.busy} onScanned={scanned} />
      </View>
      {invalid && <ProductHint error>{tr('e2ee.pairInvalid')}</ProductHint>}
      {!!target && (
        <Confirm
          title={tr('e2ee.pairApprove')}
          message={tr('e2ee.pairApproveHint', { device: target.deviceID })}
          confirmLabel={tr('e2ee.pairApprove')}
          busy={task.busy}
          error={task.error}
          onCancel={() => setTarget(undefined)}
          onConfirm={approve}
        />
      )}
    </>
  )
}
