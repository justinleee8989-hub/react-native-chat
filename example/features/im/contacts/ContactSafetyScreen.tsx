import React, { useCallback, useEffect, useState } from 'react'
import { Platform, Text, View } from 'react-native'
import { useLocalSearchParams } from 'expo-router'
import { captureOpenIMSession, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import type { Session } from '../domain/types'
import { publishContactSecurity } from '../e2ee/contact-security'
import { ProductHint, SettingField } from '../groups/group-ui'
import { useT } from '../i18n'
import { type ContactSafety, type ContactSafetyAction, loadContactSafety } from '../infrastructure/e2ee/contact-safety'
import { useTask } from '../shared/useTask'
import { ProductButton, ProductCard } from '../ui/primitives'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { ProductQRCode } from './FriendQRCode'
import { QRScanner } from './QRScanner'

export default function ContactSafetyScreen () {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { session, config } = useOpenIM('session', 'config')
  const tr = useT()
  if (!session)
    return <LoginScreen />
  if (!id)
    return <ProductPage title={tr('e2ee.safetyCode')} busy={false} error={tr('e2ee.nativeOnly')} />
  return <SafetyContent key={`${session.userID}:${id}`} peerID={id} session={session} chatURL={config.chat} />
}

function SafetyContent ({ peerID, session, chatURL }: { peerID: string, session: Session, chatURL: string }) {
  const tr = useT()
  const theme = useProductTheme()
  const { run, busy, error } = useTask()
  const [safety, setSafety] = useState<ContactSafety>()
  const [input, setInput] = useState('')
  const [scanning, setScanning] = useState(false)

  const load = useCallback((action?: ContactSafetyAction) => {
    void run(async current => {
      const sessionCurrent = captureOpenIMSession(session.userID)
      const auth = { session, baseURL: chatURL, current: () => current() && sessionCurrent() }
      const state = await loadContactSafety(auth, peerID, action)
      if (auth.current()) {
        publishContactSecurity(auth, peerID, state.changed, state.previouslyVerified)
        setSafety(state)
        if (action?.proof)
          setInput('')
      }
    })
  }, [run, session, chatURL, peerID])

  useEffect(() => load(), [load])

  return (
    <ProductPage title={tr('e2ee.safetyCode')} busy={busy} error={error} onRetry={() => load()}>
      {safety && (
        <>
          {safety.changed && <ProductHint error={safety.previouslyVerified}>{tr(safety.previouslyVerified ? 'e2ee.safetyChangedVerified' : 'e2ee.safetyChanged')}</ProductHint>}
          {safety.changed && (
            <ProductInset>
              {/* Taking the new key without comparing: it is no longer verified, and group keys reach the contact again. */}
              <ProductButton title={tr('e2ee.acceptSafety')} variant={safety.previouslyVerified ? 'danger' : 'soft'} disabled={busy} onPress={() => load({ accept: true })} />
            </ProductInset>
          )}
          {safety.verified && <ProductHint>{tr('e2ee.safetyVerified')}</ProductHint>}
          <ProductInset>
            <ProductCard>
              <View style={{ alignItems: 'center', padding: 18, gap: 16 }}>
                <ProductQRCode value={safety.qrPayload} size={200} />
                <Text selectable style={{ color: theme.text, fontSize: 18, textAlign: 'center', fontVariant: ['tabular-nums'] }}>
                  {safety.decimal.match(/.{1,5}/g)?.join(' ')}
                </Text>
              </View>
            </ProductCard>
          </ProductInset>
          {!safety.verified && (
            <>
              <ProductHint>{tr('e2ee.safetyHint')}</ProductHint>
              <ProductInset>
                <ProductCard>
                  <SettingField
                    accessibilityLabel={tr('e2ee.peerSafetyInput')}
                    placeholder={tr('e2ee.peerSafetyInput')}
                    keyboardType='number-pad'
                    editable={!busy}
                    value={input}
                    onChangeText={setInput}
                  />
                </ProductCard>
              </ProductInset>
              <ProductInset>
                <ProductButton
                  title={tr('e2ee.verifySafety')}
                  disabled={busy || !/^\d{60}$/.test(input.replace(/\s/g, ''))}
                  onPress={() => load({ proof: input })}
                />
              </ProductInset>
              <ProductInset>
                {Platform.OS !== 'web' && <ProductButton title={tr('e2ee.scanSafety')} variant='soft' disabled={busy || scanning} onPress={() => setScanning(true)} />}
                {scanning && (
                  <View style={{ height: 240, overflow: 'hidden' }}>
                    <QRScanner active={!busy} onScanned={value => {
                      setScanning(false)
                      load({ proof: value })
                    }}
                    />
                  </View>
                )}
              </ProductInset>
            </>
          )}
        </>
      )}
    </ProductPage>
  )
}
