import React, { useCallback, useState } from 'react'
import { Text, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { platformID } from '../config'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { fetchLoginDevices, type LoginDevice, signOutDevices } from '../infrastructure/openim/account-settings-api'
import { storage } from '../infrastructure/storage/storage'
import { shortTime } from '../messages/presentation'
import { rememberedValue } from '../shared/remembered'
import { Confirm } from '../shared/shared'
import { useRememberedLoad } from '../shared/useRemembered'
import { useTask } from '../shared/useTask'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { platformNameKey } from './device-platforms'
import { useEncryptionReadiness } from './encryption-readiness'

// What the page showed last, so that it opens again with the list instead of its placeholders,
// which the list replaced in the middle of the page sliding in. Saved on the device too (the list
// is the chat server's), for the first visit after a cold start and offline.
const remembered = rememberedValue<LoginDevice[]>({ name: 'devices', storage })

/**
 * 我的 → 设备: this device first, then the other platforms signed in, each can be signed out.
 * A new device signing in can also be approved here by scanning its code.
 */
export default function DevicesScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <Devices key={session.userID} session={session} chatURL={config.chat} /> : <LoginScreen />
}

function Devices ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const { run } = task
  const router = useRouter()
  // Only a device that can let others in offers to: a new sign-in waits for its approval.
  const ready = useEncryptionReadiness() === 'ready'
  const account = `${session.userID}:${session.imToken}`
  const [devices, setDevices] = useState<LoginDevice[] | undefined>(() => remembered.get(account))
  useRememberedLoad(remembered, account, list => setDevices(shown => shown ?? list))
  // The device to sign out, or 'others' for all but this one.
  const [pending, setPending] = useState<LoginDevice | 'others'>()
  const load = useCallback((quiet = false) => run(async current => {
    const list = await fetchLoginDevices(session, chatURL)
    if (current()) {
      setDevices(list)
      remembered.set(account, list)
    }
  }, { quiet }), [run, session, chatURL, account])
  useFocusEffect(useCallback(() => {
    void load(true)
  }, [load]))
  const others = (devices || []).filter(device => device.platformID !== platformID)
  const name = (device: { platformID: number }) => tr(platformNameKey(device.platformID))
  const when = (device: LoginDevice) => device.online ? tr('devices.online') : tr('devices.signedIn', { time: shortTime(device.loginTime, tr) })
  return (
    <ProductPage
      title={tr('devices.title')}
      backHref='/(tabs)/me'
      {...task}
      initialLoading={!devices && !task.error}
      onRetry={() => {
        void load()
      }}
    >
      <ProductSection>{tr('devices.thisDevice')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={name({ platformID })}
            trailing={<Text style={{ color: t.ok, fontSize: 15 }}>{tr('devices.online')}</Text>}
          />
        </ProductCard>
      </ProductInset>
      {ready && (
        <>
          <View style={{ height: 12 }} />
          <ProductInset>
            <ProductCard>
              <ProductRow title={tr('devices.pairNew')} onPress={() => router.push('/chats/encryption-pairing?mode=scan')} />
            </ProductCard>
          </ProductInset>
        </>
      )}
      {others.length > 0 && <View style={{ height: 12 }} />}
      {others.length > 0 && (
        <ProductInset>
          <ProductCard>
            <ProductRow title={tr('devices.signOutOthers')} danger centered onPress={task.busy ? undefined : () => setPending('others')} />
          </ProductCard>
        </ProductInset>
      )}
      <ProductSection>{tr('devices.otherDevices')}</ProductSection>
      <ProductInset>
        <ProductCard>
          {others.length
            ? others.map(device => (
              <ProductRow
                key={device.platformID}
                title={name(device)}
                subtitle={when(device)}
                onPress={task.busy ? undefined : () => setPending(device)}
              />
            ))
            : <ProductRow title={tr('devices.none')} chevron={false} />}
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('devices.hint')}</ProductHint>
      {pending && (
        <Confirm
          title={pending === 'others' ? tr('devices.signOutOthersTitle') : tr('devices.signOutTitle', { name: name(pending) })}
          message={tr('devices.signOutMessage')}
          confirmLabel={tr('devices.signOut')}
          busy={task.busy}
          error={task.error}
          onCancel={() => setPending(undefined)}
          onConfirm={() => {
            const ids = pending === 'others' ? others.map(device => device.platformID) : [pending.platformID]
            void run(async current => {
              await signOutDevices(session, chatURL, ids)
              // Kept without them as well, even if the page has gone: they are signed out.
              remembered.set(account, (remembered.get(account) || []).filter(device => !ids.includes(device.platformID)))
              if (!current())
                return
              setDevices(list => (list || []).filter(device => !ids.includes(device.platformID)))
              setPending(undefined)
            })
          }}
        />
      )}
    </ProductPage>
  )
}
