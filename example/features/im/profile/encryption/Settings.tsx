import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppState } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useOpenIM } from '../../application/store'
import { ProductHint, SettingField } from '../../groups/group-ui'
import { useT } from '../../i18n'
import type { EncryptionOwner } from '../../infrastructure/e2ee/group-keys/session'
import { withRecoveryCode } from '../../infrastructure/e2ee/web/recovery-secret'
import { useTask } from '../../shared/useTask'
import { ProductButton, ProductCard, ProductRow } from '../../ui/primitives'
import { ProductInset, ProductPage, ProductSection } from '../../ui/ProductPage'
import { ensureEncryption, setEncryptionReadiness } from '../encryption-readiness'
import { EncryptionChoice, EncryptionExpand, EncryptionStatusCard } from '../encryption-ui'
import Devices from './Devices'
import RecoveryCode from './RecoveryCode'
import Reset from './Reset'

type Owner = EncryptionOwner
type Status = Awaited<ReturnType<Owner['actions']['status']>>

export default function Settings ({ owner, baseURL, userID }: { owner: Owner, baseURL: string, userID: string }) {
  const tr = useT()
  const router = useRouter()
  const { run, busy: loading, error } = useTask()
  // Its failure (a mistyped code) is said by the field, not as the page failing to load.
  const restoring = useTask()
  const busy = loading || restoring.busy
  const [status, setStatus] = useState<Status>()
  const [code, setCode] = useState('')
  const [recoveryOpen, setRecoveryOpen] = useState(false)
  // Read when needed: the session object may be rebuilt on every render.
  const { session } = useOpenIM('session')
  const sessionRef = useRef(session)
  useLayoutEffect(() => {
    sessionRef.current = session
  })
  const refresh = useCallback(() => {
    void run(async current => {
      let value = await owner.actions.status()
      const session = sessionRef.current
      if (session && value.enrollment === 'new') {
        // The first device of the account turns encryption on by itself; nothing to choose.
        if (current())
          setStatus(value)
        await ensureEncryption(session, baseURL)
        value = await owner.actions.status()
      }
      if (current())
        setStatus(value)
    }, { quiet: true })
  }, [baseURL, owner, run])
  useEffect(refresh, [refresh])
  useEffect(() => {
    const session = sessionRef.current
    if (status && session?.userID === userID)
      setEncryptionReadiness(baseURL, session, status.enrollment === 'active' ? 'ready' : 'setup')
  }, [baseURL, status, userID])
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active')
        setCode('')
    })
    return () => {
      subscription.remove()
      setCode('')
    }
  }, []))
  const restore = () => {
    const value = code
    setCode('')
    void restoring.run(async current => {
      await withRecoveryCode(value, bytes => owner.actions.restore(bytes))
      const next = await owner.actions.status()
      if (current())
        setStatus(next)
    })
  }
  const enrollment = status?.enrollment
  const pair = () => router.push('/chats/encryption-pairing?mode=scan')
  return (
    <ProductPage
      title={tr('e2ee.title')}
      busy={busy}
      error={error}
      initialLoading={!status}
      onRetry={refresh}
      backHref='/chats/privacy'
    >
      {!!status && !!error && (
        <ProductInset>
          <ProductButton title={tr('assets.retry')} disabled={busy} onPress={refresh} />
        </ProductInset>
      )}
      {enrollment === 'new' && <EncryptionStatusCard tone='warn' title={tr('e2ee.statusStarting')} subtitle={tr('e2ee.statusStartingHint')} />}
      {enrollment === 'restore' && <EncryptionStatusCard tone='off' title={tr('e2ee.statusOff')} subtitle={tr('e2ee.statusOffHint')} />}
      {enrollment === 'active' && status && (
        <>
          <EncryptionStatusCard tone='ok' title={tr('e2ee.statusOn')} subtitle={tr('e2ee.deviceReady')} />
          <Devices owner={owner} deviceID={status.deviceID} disabled={busy} onPair={pair} />
          <ProductInset>
            <ProductCard>
              <ProductRow title={tr('e2ee.backupRecoveryCode')} chevron={false} onPress={() => setRecoveryOpen(open => !open)} trailing={<EncryptionExpand open={recoveryOpen} />} />
            </ProductCard>
          </ProductInset>
          {recoveryOpen && <RecoveryCode owner={owner} disabled={busy} />}
        </>
      )}
      {enrollment === 'restore' && (
        <>
          <ProductSection>{tr('e2ee.chooseSetup')}</ProductSection>
          <ProductInset>
            <ProductCard>
              <EncryptionChoice icon='device' title={tr('e2ee.pairReceive')} subtitle={tr('e2ee.otherDeviceHint')} disabled={busy} onPress={() => router.push('/chats/encryption-pairing')} />
            </ProductCard>
          </ProductInset>
          <ProductSection>{tr('e2ee.useRecoveryCode')}</ProductSection>
          <ProductInset>
            <ProductCard>
              <SettingField
                editable={!busy}
                accessibilityLabel={tr('e2ee.recoveryCode')}
                placeholder={tr('e2ee.recoveryCode')}
                value={code}
                onChangeText={setCode}
                autoCorrect={false}
                autoCapitalize='characters'
                secureTextEntry
              />
            </ProductCard>
            <ProductButton title={tr('e2ee.restore')} disabled={busy || !code.trim()} onPress={restore} />
          </ProductInset>
          {restoring.error ? <ProductHint error>{restoring.error}</ProductHint> : <ProductHint>{tr('e2ee.useRecoveryCodeHint')}</ProductHint>}
          <Reset
            baseURL={baseURL}
            disabled={busy}
            onReset={async (email, verifyCode) => {
              const next = await owner.actions.reset({ email, code: verifyCode })
              setStatus(next)
            }}
          />
        </>
      )}
    </ProductPage>
  )
}
