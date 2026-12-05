import React, { useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { Fonts } from '@/constants/theme'
import { ProductQRCode } from '../contacts/FriendQRCode'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { errorMessage } from '../shared/error-message'
import { useProductLayout } from '../ui/preferences'
import { ProductButton } from '../ui/ProductControls'
import { ProductInset } from '../ui/ProductPage'
import { ProductPressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'

/**
 * The new device's side of pairing: the QR code for a trusted device to scan (and the same payload
 * as text, for a browser that cannot scan), or the two steps of checking from that device's alert,
 * and refresh. Side by side on desktop, stacked on a phone. Once a
 * trusted device answers, the check code replaces the waiting line, and on a phone the QR code
 * too, so it is on screen without scrolling.
 */
export function PairingCodePanel ({ qr, checkCode, failure, refresh }: { qr: string, checkCode?: string, failure: unknown, refresh: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  const { desktop } = useProductLayout()
  const [showPayload, setShowPayload] = useState(false)
  // The code in front of the user replaces the QR code on a phone, and with it the step to scan it.
  // A request that ended (expired, voided) shows no code: only why, and refresh.
  const showQR = (desktop || !checkCode) && (!!qr || !failure)
  const steps = [tr('e2ee.pairStep1'), tr('e2ee.pairStep2')]
  return (
    <>
      <ProductInset>
        <View style={{ marginTop: 8, flexDirection: desktop ? 'row' : 'column', gap: desktop ? 24 : 16, alignItems: desktop ? 'flex-start' : 'stretch' }}>
          {showQR && (
            <View style={{ backgroundColor: t.surface, borderRadius: 16, padding: 20, alignItems: 'center', gap: 12 }}>
              <View style={{ width: 240, height: 240, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderRadius: 12 }}>
                {qr ? <ProductQRCode value={qr} size={224} plain /> : <ActivityIndicator color={t.accent} />}
              </View>
              <Text style={{ color: t.text, fontSize: 15, lineHeight: 22, textAlign: 'center' }}>{tr('e2ee.pairScanCaption')}</Text>
              {!!qr && (
                <ProductPressable accessibilityRole='button' hitSlop={8} onPress={() => setShowPayload(value => !value)} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                  <Text style={{ color: t.accent, fontSize: 14, fontWeight: '500' }}>{tr('e2ee.pairPayload')}</Text>
                </ProductPressable>
              )}
            </View>
          )}
          <View style={{ flex: desktop ? 1 : undefined, gap: 14, paddingTop: desktop ? 4 : 0, paddingHorizontal: desktop ? 0 : 16 }}>
            {showQR && <Text style={{ color: t.text2, fontSize: 13, fontWeight: '600' }}>{tr('e2ee.pairOrCheck')}</Text>}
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
                <Text selectable style={{ color: t.text, fontSize: 32, lineHeight: 40, fontWeight: '600', fontFamily: Fonts.mono, letterSpacing: 2 }}>{checkCode}</Text>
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
          <Text selectable style={{ marginTop: 12, padding: 16, borderRadius: 16, backgroundColor: t.surface, color: t.text, fontSize: 13, lineHeight: 19, fontFamily: Fonts.mono }}>{qr}</Text>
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
