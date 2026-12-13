import React, { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { ProductHint, SettingField } from '../groups/group-ui'
import { useT } from '../i18n'
import type { ReportDraft } from '../infrastructure/e2ee/group-keys/report'
import { getEncryptionSession } from '../infrastructure/openim/client'
import { useTask } from '../shared/useTask'
import { ProductButton, ProductCard } from '../ui/primitives'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

export default function MessageReportScreen ({ id, messageID }: { id: string, messageID: string }) {
  const { session, config } = useOpenIM('session', 'config')
  if (!session)
    return <LoginScreen />
  return <ReportSession key={`${config.chat}:${session.userID}:${id}:${messageID}`} id={id} messageID={messageID} />
}

function ReportSession ({ id, messageID }: { id: string, messageID: string }) {
  const { session, config } = useOpenIM('session', 'config')
  const tr = useT()
  const theme = useProductTheme()
  const { run, busy, error } = useTask()
  const [draft, setDraft] = useState<ReportDraft>()
  const [reason, setReason] = useState('')
  const [confirmed, setConfirmed] = useState(false)
  const [receipt, setReceipt] = useState('')
  const revision = useRef(0)
  const clear = useCallback(() => {
    revision.current++
    setDraft(undefined)
    setReason('')
    setConfirmed(false)
  }, [])
  useFocusEffect(useCallback(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active')
        clear()
    })
    return () => {
      subscription.remove()
      clear()
    }
  }, [clear]))
  const load = useCallback(() => {
    if (!session)
      return
    const expected = revision.current
    const sessionCurrent = captureOpenIMSession(session.userID)
    void run(async current => {
      const active = () => current() && sessionCurrent() && expected === revision.current && AppState.currentState === 'active'
      const owner = await getEncryptionSession({ session, baseURL: config.chat, current: sessionCurrent })
      const next = await owner.actions.reportDraft(id, messageID, active)
      if (active())
        setDraft(next)
    })
  }, [config.chat, id, messageID, run, session])
  useEffect(load, [load])
  const submit = () => {
    if (!session || !draft || !confirmed)
      return
    const expected = revision.current
    const sessionCurrent = captureOpenIMSession(session.userID)
    void run(async current => {
      const active = () => current() && sessionCurrent() && expected === revision.current && AppState.currentState === 'active'
      const owner = await getEncryptionSession({ session, baseURL: config.chat, current: sessionCurrent })
      const value = await owner.actions.report(draft, reason, active)
      if (active()) {
        setReceipt(value)
        clear()
      }
    })
  }
  const changeReason = (value: string) => {
    setReason(value)
    setConfirmed(false)
  }
  return (
    <ProductPage title={tr('e2ee.report')} busy={busy} error={error} onRetry={load} backHref='/chats'>
      {receipt ? <ProductHint>{tr('e2ee.reportSent')}</ProductHint> : (
        <>
          <ProductHint>{tr('e2ee.reportDisclosure')}</ProductHint>
          {draft && (
            <>
              <ProductHint>{tr('e2ee.reportOriginal')}</ProductHint>
              <ProductInset>
                <ProductCard>
                  <Text style={{ color: theme.text, padding: 16 }}>
                    {draft.preview || tr('e2ee.reportStructured')}
                  </Text>
                </ProductCard>
                {draft.attachment && <ProductHint>{tr('e2ee.reportAttachment')}</ProductHint>}
                <SettingField
                  accessibilityLabel={tr('e2ee.reportReason')}
                  placeholder={tr('e2ee.reportReason')}
                  value={reason}
                  onChangeText={changeReason}
                  editable={!busy}
                  multiline
                  maxLength={500}
                />
                {confirmed && <ProductHint>{tr('e2ee.reportConfirmHint')}</ProductHint>}
                <ProductButton
                  title={tr(confirmed ? 'e2ee.reportConfirm' : 'e2ee.reportContinue')}
                  disabled={busy || !reason.trim()}
                  onPress={confirmed ? submit : () => setConfirmed(true)}
                />
              </ProductInset>
            </>
          )}
          {!draft && !busy && !error && (
            <ProductInset>
              <ProductButton title={tr('e2ee.reportReload')} onPress={load} />
            </ProductInset>
          )}
        </>
      )}
    </ProductPage>
  )
}
