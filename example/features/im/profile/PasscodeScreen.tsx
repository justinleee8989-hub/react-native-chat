import React, { useEffect, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import {
  appLockCodeLength,
  autoLockChoices,
  lockAppNow,
  setAppLockAuto,
  setAppLockBiometrics,
  setAppLockCode,
  turnOffAppLock,
  useAppLock,
} from '../application/app-lock'
import { biometricKind, type BiometricKind } from '../application/biometrics'
import { ProductHint } from '../groups/group-ui'
import { type MessageKey, useT } from '../i18n'
import { showProductToast } from '../shared/ProductToast'
import { PinDots, PinPad } from '../ui/PinPad'
import { ProductButton, ProductCard, ProductRow, ProductSheet, ProductSwitch } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'

const autoLockLabels: Record<number, MessageKey> = {
  0: 'lock.autoNow',
  60: 'lock.auto1m',
  300: 'lock.auto5m',
  3600: 'lock.auto1h',
}

/** 隐私与安全 → 密码锁: an introduction while it is off, its settings while it is on. */
export default function PasscodeScreen () {
  const tr = useT()
  const lock = useAppLock()
  const [setting, setSetting] = useState<'new' | 'change'>()
  const [kind, setKind] = useState<BiometricKind | null>(null)
  const [autoMenu, setAutoMenu] = useState(false)
  useEffect(() => {
    void biometricKind().then(setKind)
  }, [])
  if (setting)
    return (
      <CodeEntry
        title={tr(setting === 'change' ? 'lock.change' : 'lock.set')}
        onCancel={() => setSetting(undefined)}
        onDone={code => {
          void setAppLockCode(code).then(() => {
            setSetting(undefined)
            showProductToast(tr(setting === 'change' ? 'lock.changed' : 'lock.turnedOn'))
          })
        }}
      />
    )
  const settings = lock.settings
  return (
    <ProductPage title={tr('lock.title')} backHref='/chats/privacy' busy={false} error=''>
      {!settings ? (
        <Intro onStart={() => setSetting('new')} />
      ) : (
        <>
          <View style={{ height: 12 }} />
          <ProductInset>
            <ProductCard>
              <ProductRow
                title={tr('lock.title')}
                trailing={<ProductSwitch accessibilityLabel={tr('lock.title')} value onValueChange={turnOffAppLock} />}
              />
            </ProductCard>
          </ProductInset>
          <View style={{ height: 24 }} />
          <ProductInset>
            <ProductCard>
              <ProductRow title={tr('lock.change')} onPress={() => setSetting('change')} />
              {kind && (
                <ProductRow
                  title={tr(kind === 'face' ? 'lock.useFaceID' : 'lock.useFingerprint')}
                  trailing={
                    <ProductSwitch
                      accessibilityLabel={tr(kind === 'face' ? 'lock.useFaceID' : 'lock.useFingerprint')}
                      value={settings.biometrics}
                      onValueChange={setAppLockBiometrics}
                    />
                  }
                />
              )}
              <ProductRow
                title={tr('lock.auto')}
                trailing={<Value text={tr(autoLockLabels[settings.autoLock])} />}
                onPress={() => setAutoMenu(true)}
              />
            </ProductCard>
          </ProductInset>
          <ProductHint>{tr('lock.autoHint')}</ProductHint>
          <View style={{ height: 12 }} />
          <ProductInset>
            <ProductCard>
              <ProductRow title={tr('lock.now')} centered onPress={lockAppNow} />
            </ProductCard>
          </ProductInset>
        </>
      )}
      {autoMenu && settings && (
        <ProductSheet
          title={tr('lock.auto')}
          onClose={() => setAutoMenu(false)}
          items={autoLockChoices.map(value => ({
            key: String(value),
            title: tr(autoLockLabels[value]),
            onPress: () => {
              setAppLockAuto(value)
              setAutoMenu(false)
            },
          }))}
        />
      )}
    </ProductPage>
  )
}

function Value ({ text }: { text: string }) {
  const t = useProductTheme()
  return <Text style={{ color: t.text2, fontSize: 15 }}>{text}</Text>
}

function Intro ({ onStart }: { onStart: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  return (
    <View style={styles.intro}>
      <View style={[styles.badge, { backgroundColor: t.accentWeak }]}>
        <ProductIcon name='lock' size={34} color={t.accent} />
      </View>
      <Text style={[styles.heading, { color: t.text }]}>{tr('lock.title')}</Text>
      <Text style={[styles.body, { color: t.text2 }]}>{tr('lock.intro')}</Text>
      <View style={{ alignSelf: 'stretch', marginTop: 28 }}>
        <ProductButton title={tr('lock.set')} onPress={onStart} />
      </View>
    </View>
  )
}

/** Typing a new code twice. */
function CodeEntry ({ title, onDone, onCancel }: { title: string, onDone: (code: string) => void, onCancel: () => void }) {
  const tr = useT()
  const t = useProductTheme()
  const [first, setFirst] = useState<string>()
  const [code, setCode] = useState('')
  const [shake, setShake] = useState(0)
  const [mismatch, setMismatch] = useState(false)
  const type = (digit: string) => {
    if (code.length >= appLockCodeLength)
      return
    const next = code + digit
    setCode(next)
    setMismatch(false)
    if (next.length < appLockCodeLength)
      return
    // A moment with every dot filled, so the last digit is seen landing.
    setTimeout(() => {
      if (first === undefined) {
        setFirst(next)
        setCode('')
      } else if (first === next) {
        onDone(next)
      } else {
        setFirst(undefined)
        setCode('')
        setMismatch(true)
        setShake(value => value + 1)
      }
    }, 120)
  }
  return (
    <ProductPage title={title} busy={false} error='' backHref='/chats/passcode' onBack={onCancel}>
      <View style={{ alignItems: 'center', paddingTop: 48, paddingBottom: 32, gap: 20 }}>
        <Text style={{ color: t.text, fontSize: 17 }}>{tr(first === undefined ? 'lock.enterNew' : 'lock.enterAgain')}</Text>
        <PinDots length={appLockCodeLength} filled={code.length} shake={shake} />
        <Text style={{ color: t.danger, fontSize: 14, minHeight: 20 }}>{mismatch ? tr('lock.mismatch') : ''}</Text>
        <PinPad onDigit={type} onDelete={() => setCode(value => value.slice(0, -1))} />
      </View>
    </ProductPage>
  )
}

const styles = StyleSheet.create({
  intro: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 40 },
  badge: { width: 72, height: 72, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  heading: { fontSize: 20, fontWeight: '600', marginTop: 16 },
  body: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10 },
})
