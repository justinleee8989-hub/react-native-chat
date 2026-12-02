import React, { useCallback, useState } from 'react'
import { AppState, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { ProductHint } from '../../groups/group-ui'
import { useT } from '../../i18n'
import type { EncryptionOwner } from '../../infrastructure/e2ee/group-keys/session'
import { useTask } from '../../shared/useTask'
import { ProductButton } from '../../ui/primitives'
import { ProductInset } from '../../ui/ProductPage'
import { RecoveryCodeBox } from '../encryption-ui'

type Owner = EncryptionOwner
/** The recovery code this device keeps; shown only on request and hidden when the page is. */
export default function RecoveryCode ({ owner, disabled }: { owner: Owner, disabled: boolean }) {
  const tr = useT()
  const { run, busy, error } = useTask()
  const [code, setCode] = useState<string>()
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active')
        setCode(undefined)
    })
    return () => {
      subscription.remove()
      setCode(undefined)
    }
  }, []))
  const show = () => {
    void run(async current => {
      const value = await owner.actions.recoveryCode()
      if (current())
        setCode(value)
    })
  }
  return <>
    <ProductHint>{tr('e2ee.backupRecoveryHint')}</ProductHint>
    {/* Apart from the note above it: the button's top touched the note's last line. */}
    <View style={{ marginTop: 12 }}>
      <ProductInset>
        {code ? <RecoveryCodeBox code={code} /> : <ProductButton title={tr('e2ee.showRecoveryCode')} disabled={busy || disabled} onPress={show} />}
      </ProductInset>
    </View>
    {!!error && <ProductHint error>{error}</ProductHint>}
  </>
}
