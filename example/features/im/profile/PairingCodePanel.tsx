import React, { useState } from 'react'
import { ActivityIndicator, Text, View } from 'react-native'
import { Fonts } from '@/constants/theme'
import { ProductQRCode } from '../contacts/FriendQRCode'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { errorMessage } from '../shared/error-message'
import { ProductSegment } from '../ui/primitives'
import { ProductButton } from '../ui/ProductControls'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset } from '../ui/ProductPage'
import { ProductPressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'

type Way = 'scan' | 'code'

/**
 * The new device's side of pairing, one way at a time: the QR code for a trusted device to scan
 * (and the same payload as text, for a browser that cannot scan), or the check code that device's
 * alert asks for. The check code arriving switches to it, as the other device now waits for it;
 * the user can still switch back. A request that ended (expired, voided) shows only why, and refresh.
 */
export function PairingCodePanel ({ qr, checkCode, failure, refresh }: { qr: string, checkCode?: string, failure: unknown, refresh: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  const [way, setWay] = useState<Way>('scan')
  const [shownCode, setShownCode] = useState(checkCode)
  const [showPayload, setShowPayload] = useState(false)
  if (checkCode !== shownCode) {
    setShownCode(checkCode)
    if (checkCode)
      setWay('code')
  }
  const ended = !!failure && !qr
  const code = !!qr && !!checkCode
  return (
    <View style={{ width: '100%', maxWidth: 440, alignSelf: 'center' }}>
      {!ended && (
        <ProductSegment
          options={[{ value: 'scan', label: tr('e2ee.pairWayScan') }, { value: 'code', label: tr('e2ee.pairWayCode') }]}
          value={way}
          onChange={value => setWay(value as Way)}
        />
      )}
      <ProductInset>
        {!ended && (
          <View style={{ marginTop: 12, paddingHorizontal: 20, paddingVertical: 24, borderRadius: 20, backgroundColor: t.surface, alignItems: 'center', gap: 16 }}>
            {way === 'scan'
              ? (
                <>
                  <View style={{ width: 240, height: 240, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderRadius: 12 }}>
                    {qr ? <ProductQRCode value={qr} size={224} plain /> : <ActivityIndicator color={t.accent} />}
                  </View>
                  <Text style={{ color: t.text, fontSize: 15, lineHeight: 22, textAlign: 'center' }}>{tr('e2ee.pairScanCaption')}</Text>
                  {!!qr && (
                    <ProductPressable accessibilityRole='button' hitSlop={12} onPress={() => setShowPayload(value => !value)} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
                      <Text style={{ color: t.accent, fontSize: 14, fontWeight: '500' }}>{tr('e2ee.pairShowText')}</Text>
                    </ProductPressable>
                  )}
                </>
              )
              : code
                ? <CheckCode code={checkCode} />
                : <CodeSteps />}
          </View>
        )}
        {way === 'scan' && !!qr && showPayload && (
          <Text selectable style={{ padding: 16, borderRadius: 16, backgroundColor: t.surface, color: t.text, fontSize: 13, lineHeight: 19, fontFamily: Fonts.mono }}>{qr}</Text>
        )}
      </ProductInset>
      {!!qr && !failure && (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 16, paddingHorizontal: 32 }}>
          {code ? <ProductIcon name='check' size={16} color={t.ok} /> : <ActivityIndicator size='small' color={t.text2} />}
          <Text style={{ color: code ? t.ok : t.text2, fontSize: 13, lineHeight: 18 }}>{tr(code ? 'e2ee.pairConnected' : 'e2ee.pairWaiting')}</Text>
        </View>
      )}
      {!!failure && <ProductHint error>{errorMessage(failure, tr)}</ProductHint>}
      <View style={{ height: 24 }} />
      <ProductInset>
        <ProductButton variant='gray' title={tr(code ? 'e2ee.pairRegenerate' : 'e2ee.pairRefresh')} onPress={refresh} />
      </ProductInset>
    </View>
  )
}

/** Before the other device taps Check: what to do there, and where its code will show. */
function CodeSteps () {
  const tr = useT()
  const t = useProductTheme()
  const steps = [
    { title: tr('e2ee.pairStep1'), hint: tr('e2ee.pairStep1Hint') },
    { title: tr('e2ee.pairStep2'), hint: tr('e2ee.pairStep2Hint') },
  ]
  return (
    <View style={{ alignSelf: 'stretch', gap: 18 }}>
      {steps.map((step, index) => (
        <View key={index} style={{ flexDirection: 'row', gap: 14 }}>
          <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: t.accentWeak, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: t.accent, fontSize: 14, fontWeight: '600' }}>{index + 1}</Text>
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={{ color: t.text, fontSize: 16, lineHeight: 24, fontWeight: '500' }}>{step.title}</Text>
            <Text style={{ color: t.text2, fontSize: 13, lineHeight: 18 }}>{step.hint}</Text>
          </View>
        </View>
      ))}
      <View style={{ height: 88, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.line, alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: t.text2, fontSize: 14 }}>{tr('e2ee.pairCodePlaceholder')}</Text>
      </View>
    </View>
  )
}

/** The code to type on the other device, a box a digit. */
function CheckCode ({ code }: { code: string }) {
  const tr = useT()
  const t = useProductTheme()
  return (
    <>
      <View style={{ alignItems: 'center', gap: 4 }}>
        <Text style={{ color: t.text, fontSize: 16, lineHeight: 24, fontWeight: '600', textAlign: 'center' }}>{tr('e2ee.pairEnterTitle')}</Text>
        <Text style={{ color: t.text2, fontSize: 13, lineHeight: 18, textAlign: 'center' }}>{tr('e2ee.pairEnterHint')}</Text>
      </View>
      {/* The code comes grouped as "123 456": a row of boxes a group. */}
      <View accessible accessibilityRole='summary' accessibilityLabel={`${tr('e2ee.pairCheckCode')} ${code}`} style={{ alignSelf: 'stretch', flexDirection: 'row', justifyContent: 'center', gap: 12 }}>
        {code.split(' ').map((group, groupIndex) => (
          <View key={groupIndex} style={{ flex: 1, maxWidth: 144, flexDirection: 'row', gap: 6 }}>
            {group.split('').map((digit, index) => (
              <View key={index} style={{ flex: 1, height: 56, borderRadius: 12, backgroundColor: t.surface2, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: t.text, fontSize: 28, fontWeight: '600', fontFamily: Fonts.mono }}>{digit}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <ProductIcon name='lock' size={14} color={t.text2} />
        <Text style={{ flexShrink: 1, color: t.text2, fontSize: 13, lineHeight: 18 }}>{tr('e2ee.pairCheckCodeHint')}</Text>
      </View>
    </>
  )
}
