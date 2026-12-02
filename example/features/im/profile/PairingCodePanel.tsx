import React, { useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { ProductQRCode } from '../contacts/FriendQRCode'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { errorMessage } from '../shared/error-message'
import { useProductLayout } from '../ui/preferences'
import { ProductButton } from '../ui/ProductControls'
import { ProductInset } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

/**
 * The new device's side of pairing: the QR code (and the same payload as text, for a browser that
 * cannot scan), three steps, and refresh. Side by side on desktop, stacked on a phone. Once a
 * trusted device answers, the check code both screens must show replaces the waiting line.
 */
export function PairingCodePanel ({ qr, checkCode, failure, refresh }: { qr: string, checkCode?: string, failure: unknown, refresh: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const [showPayload, setShowPayload] = useState(false)
  const steps = [tr('e2ee.pairStep1'), tr('e2ee.pairStep2'), tr('e2ee.pairStep3')]
  return (
    <>
      <ProductInset>
        <View style={{ marginTop: 8, flexDirection: desktop ? 'row' : 'column', gap: desktop ? 24 : 16, alignItems: desktop ? 'flex-start' : 'stretch' }}>
          <View style={{ backgroundColor: t.surface, borderRadius: 16, padding: 20, alignItems: 'center', gap: 12 }}>
            <View style={{ width: 240, height: 240, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderRadius: 12 }}>
              {qr ? <ProductQRCode value={qr} size={224} plain /> : <ActivityIndicator color={t.accent} />}
            </View>
            {!!qr && <ProductButton compact variant='gray' title={tr('e2ee.pairPayload')} onPress={() => setShowPayload(value => !value)} />}
          </View>
          <View style={{ flex: desktop ? 1 : undefined, gap: 14, paddingTop: desktop ? 4 : 0, paddingHorizontal: desktop ? 0 : 16 }}>
            {steps.map((step, index) => (
              <View key={index} style={{ flexDirection: 'row', gap: 12 }}>
                <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: t.accentWeak, alignItems: 'center', justifyContent: 'center' }}>
                  <Text style={{ color: t.accent, fontSize: 13, fontWeight: '600' }}>{index + 1}</Text>
                </View>
                <Text style={{ flex: 1, color: t.text, fontSize: 15, lineHeight: 22 }}>{step}</Text>
              </View>
            ))}
            {!!qr && !!checkCode && (
              <View accessibilityRole='summary' style={{ marginTop: 4, padding: 16, borderRadius: 16, backgroundColor: t.surface, gap: 6 }}>
                <Text style={{ color: t.text2, fontSize: 13 }}>{tr('e2ee.pairCheckCode')}</Text>
                <Text selectable style={{ color: t.text, fontSize: 32, lineHeight: 40, fontWeight: '600', fontFamily: 'Menlo', letterSpacing: 2 }}>{checkCode}</Text>
                <Text style={{ color: t.text2, fontSize: 13, lineHeight: 18 }}>{tr('e2ee.pairCheckCodeHint')}</Text>
              </View>
            )}
            {!!qr && !checkCode && !failure && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <ActivityIndicator size='small' color={t.text2} />
                <Text style={{ color: t.text2, fontSize: 13 }}>{tr('e2ee.pairWaiting')}</Text>
              </View>
            )}
          </View>
        </View>
      </ProductInset>
      {!!qr && showPayload && (
        <ProductInset>
          <Text selectable style={{ marginTop: 12, padding: 16, borderRadius: 16, backgroundColor: t.surface, color: t.text, fontSize: 13, lineHeight: 19, fontFamily: 'Menlo' }}>{qr}</Text>
        </ProductInset>
      )}
      <ProductHint>{tr('e2ee.pairReceiveHint')}</ProductHint>
      {!!failure && <ProductHint error>{errorMessage(failure, tr)}</ProductHint>}
      <View style={{ height: 16 }} />
      <ProductInset>
        <ProductButton variant='gray' title={tr('e2ee.pairRefresh')} onPress={refresh} />
      </ProductInset>
    </>
  )
}
