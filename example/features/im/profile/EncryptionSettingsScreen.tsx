import React, { useCallback, useEffect, useState } from 'react'
import { Platform } from 'react-native'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import type { Session } from '../domain/types'
import { useT } from '../i18n'
import type { EncryptionOwner } from '../infrastructure/e2ee/group-keys/session'
import { getEncryptionSession } from '../infrastructure/openim/client'
import { useTask } from '../shared/useTask'
import { ProductPage } from '../ui/ProductPage'
import { EncryptionStatusCard } from './encryption-ui'
import Settings from './encryption/Settings'

export default function EncryptionSettingsScreen () {
  const tr = useT()
  const { session, config } = useOpenIM()
  if (!session)
    return <LoginScreen />
  // Browsers expose WebCrypto and protected storage only to secure origins.
  if (Platform.OS === 'web' && !globalThis.isSecureContext)
    return (
      <ProductPage title={tr('e2ee.title')} busy={false} error='' backHref='/chats/settings?section=security'>
        <EncryptionStatusCard tone='off' title={tr('e2ee.webInsecure')} subtitle={tr('e2ee.webInsecureHint')} />
      </ProductPage>
    )
  return <Account key={`${config.chat}:${session.userID}:${session.imToken}:${session.chatToken}`} session={session} baseURL={config.chat} />
}

function Account ({ session, baseURL }: { session: Session, baseURL: string }) {
  const tr = useT()
  const { run, busy, error } = useTask()
  const [owner, setOwner] = useState<EncryptionOwner>()
  const refresh = useCallback(() => {
    void run(async current => {
      // Screen cancellation must not invalidate the shared account worker.
      const auth = { session, baseURL, current: captureOpenIMSession(session.userID) }
      const value = await getEncryptionSession(auth)
      if (current() && auth.current())
        setOwner(value)
    })
  }, [run, session, baseURL])
  useEffect(refresh, [refresh])
  if (owner)
    return <Settings owner={owner} baseURL={baseURL} userID={session.userID} />
  return <ProductPage title={tr('e2ee.title')} busy={busy} error={error} initialLoading onRetry={refresh} backHref='/chats/settings?section=security' />
}
