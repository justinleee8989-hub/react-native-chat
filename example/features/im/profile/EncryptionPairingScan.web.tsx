import React, { useCallback, useRef, useState } from 'react'
import { useFocusEffect } from 'expo-router'
import { captureOpenIMSession } from '../application/store'
import { parsePairingQR } from '../e2ee/pairing-wire'
import { ProductHint, SettingField } from '../groups/group-ui'
import { useT } from '../i18n'
import { getEncryptionSession } from '../infrastructure/openim/client.web'
import { ProductError } from '../shared/product-error'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductButton, ProductCard } from '../ui/primitives'
import { ProductInset } from '../ui/ProductPage'
import type { PairingProps } from './EncryptionPairingReceive'

/** Uses the product's existing browser constraint: camera scanning is mobile
 * only. A pasted pairing payload receives the same scope/expiry verification
 * and the same explicit approval as a scan; it is never approved on input.
 */
export default function EncryptionPairingScan ({ session, chatURL, onComplete }: PairingProps) {
  const tr = useT()
  const task = useTask()
  const [value, setValue] = useState('')
  const [target, setTarget] = useState<{ qr: string, deviceID: string }>()
  const [invalid, setInvalid] = useState(false)
  const [active, setActive] = useState(false)
  const foreground = useRef(0)
  useFocusEffect(useCallback(() => {
    const visibility = () => {
      foreground.current++
      setActive(document.visibilityState === 'visible')
      if (document.visibilityState !== 'visible') {
        setTarget(undefined)
        setValue('')
      }
    }
    visibility()
    document.addEventListener('visibilitychange', visibility)
    return () => {
      foreground.current++
      document.removeEventListener('visibilitychange', visibility)
      setTarget(undefined)
      setValue('')
      setActive(false)
    }
  }, []))
  const inspect = () => {
    if (!active || task.busy)
      return
    try {
      const parsed = parsePairingQR(value.trim(), session.userID, chatURL)
      setTarget({ qr: value.trim(), deviceID: parsed.deviceID })
      setInvalid(false)
    } catch {
      setInvalid(true)
    }
  }
  const approve = () => {
    const selected = target
    if (!selected || !active)
      return
    const revision = foreground.current
    void task.run(async current => {
      const visible = () => current() && foreground.current === revision && document.visibilityState === 'visible'
      const auth = { session, baseURL: chatURL, current: captureOpenIMSession(session.userID) }
      const owner = await getEncryptionSession(auth)
      if (!visible())
        throw new ProductError('session.signInFirst')
      await owner.actions.approvePairing(selected.qr, visible)
      if (visible() && auth.current()) {
        setTarget(undefined)
        setValue('')
        onComplete()
      }
    })
  }
  return (
    <>
      <ProductHint>{tr('e2ee.pairPasteHint')}</ProductHint>
      <ProductInset>
        <ProductCard>
          <SettingField
            accessibilityLabel={tr('e2ee.pairPayload')}
            placeholder={tr('e2ee.pairPayload')}
            value={value}
            onChangeText={setValue}
            editable={active && !task.busy}
            multiline
            maxLength={4096}
            autoCapitalize='none'
            autoCorrect={false}
          />
        </ProductCard>
        <ProductButton title={tr('e2ee.pairInspect')} disabled={!active || task.busy || !value.trim()} onPress={inspect} />
      </ProductInset>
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
