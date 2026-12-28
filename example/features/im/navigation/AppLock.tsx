import React, { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet, Text, View } from 'react-native'
import { type Href, useRouter } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { appLockCodeLength, startAppLock, turnOffAppLock, unlockApp, unlockAppByBiometrics, useAppLock } from '../application/app-lock'
import { biometricKind, confirmOwner, type BiometricKind } from '../application/biometrics'
import { logout, useOpenIM } from '../application/store'
import { useT, type Translate } from '../i18n'
import { PinDots, PinPad } from '../ui/PinPad'
import { ProductButton } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductPressable as Pressable } from '../ui/ProductPressable'
import { useProductTheme } from '../ui/theme'
import { TopLayer } from '../ui/TopLayer'

/** Covers the whole app while the passcode lock is closed. Signed out, there is nothing to cover. */
export default function AppLock () {
  const { session } = useOpenIM('session')
  const lock = useAppLock()
  useEffect(startAppLock, [])
  if (!session)
    return null
  if (!lock.loaded)
    return <Cover />
  return lock.locked ? <LockScreen biometrics={!!lock.settings?.biometrics} waitUntil={lock.waitUntil} /> : null
}

function Cover ({ children }: React.PropsWithChildren) {
  const t = useProductTheme()
  return (
    <TopLayer>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: t.bg }]}>{children}</View>
    </TopLayer>
  )
}

const second = 1000
const minute = 60 * second
/** How long until the next try, in minutes when more than one is left, else in seconds. */
function waitMessage (ms: number, tr: Translate) {
  return ms > minute
    ? tr('lock.waitMinutes', { minutes: Math.ceil(ms / minute) })
    : tr('lock.wait', { seconds: Math.ceil(ms / second) })
}

function LockScreen ({ biometrics, waitUntil }: { biometrics: boolean, waitUntil: number }) {
  const tr = useT()
  const t = useProductTheme()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { busy } = useOpenIM('busy')
  const [code, setCode] = useState('')
  const [shake, setShake] = useState(0)
  const [wrong, setWrong] = useState(false)
  const [kind, setKind] = useState<BiometricKind | null>(null)
  const [forgot, setForgot] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const asked = useRef(false)
  const waiting = waitUntil > now
  useEffect(() => {
    if (!waiting)
      return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waiting])
  const askBiometrics = useCallback(() => {
    void confirmOwner(tr('lock.biometricsPrompt'), tr('common.cancel')).then(ok => {
      if (ok)
        unlockAppByBiometrics()
    })
  }, [tr])
  useEffect(() => {
    if (!biometrics)
      return
    void biometricKind().then(found => {
      setKind(found)
      // Once per lock: cancelling the system sheet leaves the number pad, and the button asks again.
      if (found && !asked.current) {
        asked.current = true
        askBiometrics()
      }
    })
  }, [biometrics, askBiometrics])
  const type = (digit: string) => {
    if (code.length >= appLockCodeLength)
      return
    const next = code + digit
    setCode(next)
    setWrong(false)
    if (next.length === appLockCodeLength)
      void unlockApp(next).then(ok => {
        if (!ok) {
          setShake(value => value + 1)
          setWrong(true)
          setCode('')
          setNow(Date.now())
        }
      })
  }
  const message = waiting ? waitMessage(waitUntil - now, tr) : wrong ? tr('lock.wrong') : ''
  return (
    <Cover>
      <View style={{ flex: 1, alignItems: 'center', paddingTop: insets.top + 72, paddingBottom: insets.bottom + 24 }}>
        <ProductIcon name='lock' size={34} color={t.accent} />
        <Text style={[styles.title, { color: t.text }]}>{tr('lock.enter')}</Text>
        <View style={{ marginTop: 24 }}>
          <PinDots length={appLockCodeLength} filled={code.length} shake={shake} />
        </View>
        <Text style={[styles.message, { color: t.danger }]}>{message}</Text>
        <View style={{ flex: 1 }} />
        <PinPad
          disabled={waiting}
          onDigit={type}
          onDelete={() => setCode(value => value.slice(0, -1))}
          extra={kind && biometrics ? (
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={tr(kind === 'face' ? 'lock.faceID' : 'lock.fingerprint')}
              onPress={askBiometrics}
              style={styles.extra}
            >
              <ProductIcon name={kind === 'face' ? 'smile' : 'user'} size={30} color={t.accent} />
            </Pressable>
          ) : undefined}
        />
        <Pressable accessibilityRole='button' onPress={() => setForgot(true)} style={{ padding: 12, marginTop: 12 }}>
          <Text style={{ color: t.accent, fontSize: 15 }}>{tr('lock.forgot')}</Text>
        </Pressable>
      </View>
      {forgot && (
        // Drawn inside the lock: a Modal would open under the lock's own window on iOS.
        <View style={[StyleSheet.absoluteFill, styles.scrim, { backgroundColor: t.scrim }]}>
          <View accessibilityViewIsModal style={[styles.dialog, { backgroundColor: t.surface }]}>
            <Text style={[styles.dialogTitle, { color: t.text }]}>{tr('lock.forgotTitle')}</Text>
            <Text style={[styles.dialogBody, { color: t.text2 }]}>{tr('lock.forgotMessage')}</Text>
            <View style={styles.dialogActions}>
              <ProductButton variant='gray' title={tr('common.cancel')} disabled={busy} onPress={() => setForgot(false)} />
              <ProductButton
                variant='danger'
                title={tr('me.signOut')}
                busy={busy}
                onPress={() => {
                  turnOffAppLock()
                  // The lock guarded every account signed in here; all of them are signed out.
                  void logout(undefined, { everyone: true }).then(() => router.replace('/auth/login' as Href))
                }}
              />
            </View>
          </View>
        </View>
      )}
    </Cover>
  )
}

const styles = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '600', marginTop: 16 },
  message: { fontSize: 14, minHeight: 20, marginTop: 16 },
  extra: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center' },
  scrim: { alignItems: 'center', justifyContent: 'center', padding: 32 },
  dialog: { width: '100%', maxWidth: 340, borderRadius: 20, padding: 20 },
  dialogTitle: { fontSize: 17, fontWeight: '600', textAlign: 'center' },
  dialogBody: { fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 8 },
  dialogActions: { flexDirection: 'row', gap: 12, marginTop: 20, justifyContent: 'center' },
})
