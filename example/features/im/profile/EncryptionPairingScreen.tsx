import React, { useCallback, useState } from 'react'
import { useLocalSearchParams } from 'expo-router'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { useT } from '../i18n'
import { ProductPage } from '../ui/ProductPage'
import { EncryptionStatusCard } from './encryption-ui'
import EncryptionPairingReceive from './EncryptionPairingReceive'
import EncryptionPairingScan from './EncryptionPairingScan'

export default function EncryptionPairingScreen () {
  const { session, config } = useOpenIM()
  const { mode } = useLocalSearchParams<{ mode?: string }>()
  const tr = useT()
  const scope = JSON.stringify([session?.userID, config.chat, mode])
  const [completedScope, setCompletedScope] = useState('')
  const done = completedScope === scope
  const onComplete = useCallback(() => setCompletedScope(scope), [scope])
  if (!session)
    return <LoginScreen />
  return (
    <ProductPage title={tr('e2ee.pairTitle')} busy={false} error='' backHref='/chats/encryption'>
      {done
        ? <EncryptionStatusCard tone='ok' title={tr('e2ee.statusOn')} subtitle={tr(mode === 'scan' ? 'e2ee.pairDone' : 'e2ee.deviceReady')} />
        : mode === 'scan'
          ? <EncryptionPairingScan key={`${config.chat}:${session.userID}`} session={session} chatURL={config.chat} onComplete={onComplete} />
          : <EncryptionPairingReceive key={`${config.chat}:${session.userID}`} session={session} chatURL={config.chat} onComplete={onComplete} />}
    </ProductPage>
  )
}
