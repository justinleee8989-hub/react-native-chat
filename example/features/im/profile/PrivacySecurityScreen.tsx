import React, { useCallback, useState } from 'react'
import { Platform, Text } from 'react-native'
import { type Href, useFocusEffect } from 'expo-router'
import { fetchAccountProfile, keptAccountProfile, useKeptAccountProfile } from '../application/account-profile'
import { useAppLock } from '../application/app-lock'
import { profile } from '../application/profile'
import { useOpenIM } from '../application/store'
import type { AccountProfile } from '../domain/account-profile'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { useMasterNavigation } from '../navigation/DesktopNavigation'
import { rememberedValue } from '../shared/remembered'
import { useRememberedLoad } from '../shared/useRemembered'
import { useTask } from '../shared/useTask'
import { setPrivacyScreen, usePrivacyScreen } from '../ui/preferences'
import { ProductCard, ProductRow, ProductSwitch } from '../ui/primitives'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { useEncryptionReadiness } from './encryption-readiness'
import { privacyOptions, type PrivacySetting } from './PrivacyOptionScreen'
import { audienceLabel, autoDeleteLabel } from './profile-format'

/** 我的 → 隐私与安全: what was 隐私与黑名单 and 账户安全, with the passcode lock. */
export default function PrivacySecurityScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <PrivacySecurity key={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} /> : null
}

const settings: PrivacySetting[] = ['lastSeen', 'birth', 'addFriend', 'call', 'groupInvite']

// The blocklist count shown last, saved on the device with the account's choices
// (`keptAccountProfile`), so the page opens with its values: they came about 1s after it on every
// visit, and offline never (2026-12-12). This visit's reads replace them.
const rememberedBlocked = rememberedValue<number>({ name: 'blocked-count', storage })

function PrivacySecurity ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const t = useProductTheme()
  const open = useMasterNavigation()
  const lock = useAppLock()
  const privacyScreen = usePrivacyScreen()
  const task = useTask()
  const { run } = task
  const keptKey = `${session.userID}:${session.imToken}`
  const [blocked, setBlocked] = useState<number | undefined>(() => rememberedBlocked.get(keptKey))
  useRememberedLoad(rememberedBlocked, keptKey, kept => setBlocked(shown => shown ?? kept))
  // The privacy choices live on the chat server; without it 黑名单 still works.
  const [account, setAccount] = useState<AccountProfile | undefined>(() => keptAccountProfile(session))
  useKeptAccountProfile(session, kept => setAccount(shown => shown ?? kept))
  const refresh = useCallback((quiet = false) => run(async current => {
    // Each as it comes: the blocklist is the SDK's own, and it waited for the chat server. A read
    // that fails keeps what the page shows.
    void fetchAccountProfile(session, chatURL).then(found => {
      if (current())
        setAccount(found)
    }, () => {})
    const list = await profile.blacklist()
    if (current()) {
      setBlocked(list.length)
      rememberedBlocked.set(keptKey, list.length)
    }
  }, { quiet }), [run, session, chatURL, keptKey])
  // Again on every visit: 黑名单 and each privacy choice are changed on their own pages.
  useFocusEffect(useCallback(() => {
    void refresh(true)
  }, [refresh]))
  const value = (text?: string) => text ? <Text style={{ color: t.text2, fontSize: 15 }}>{text}</Text> : undefined
  return (
    <ProductPage title={tr('me.privacySecurity')} backHref='/(tabs)/me' {...task} onRetry={() => {
      void refresh()
    }}
    >
      <ProductSection>{tr('privacy.security')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('lock.title')}
            trailing={value(lock.settings ? tr('common.on') : tr('common.off'))}
            onPress={() => open('/chats/passcode' as Href)}
          />
          <ProductRow
            title={tr('twoStep.title')}
            trailing={value(account ? tr(account.twoStep ? 'common.on' : 'common.off') : undefined)}
            onPress={() => open('/chats/two-step' as Href)}
          />
          <ProductRow title={tr('password.title')} onPress={() => open('/chats/settings?section=security' as Href)} />
          <ProductRow title={tr('e2ee.title')} trailing={<EncryptionEntryStatus />} onPress={() => open('/chats/encryption' as Href)} />
          {Platform.OS !== 'web' && (
            <ProductRow
              title={tr('privacy.screen')}
              trailing={<ProductSwitch accessibilityLabel={tr('privacy.screen')} value={privacyScreen} onValueChange={setPrivacyScreen} />}
            />
          )}
        </ProductCard>
      </ProductInset>
      {Platform.OS !== 'web' && <ProductHint>{tr(Platform.OS === 'android' ? 'privacy.screenHintAndroid' : 'privacy.screenHintIOS')}</ProductHint>}
      <ProductSection>{tr('privacy.privacy')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('privacy.blocked')}
            trailing={value(blocked === undefined ? undefined : tr('me.blockedCount', { count: blocked }))}
            onPress={() => open('/chats/settings?section=privacy' as Href)}
          />
          {settings.map(setting => (
            <ProductRow
              key={setting}
              title={tr(privacyOptions[setting].title)}
              trailing={value(account ? tr(audienceLabel(privacyOptions[setting].value(account))) : undefined)}
              onPress={account ? () => open(`/chats/privacy-option?setting=${setting}` as Href) : undefined}
            />
          ))}
        </ProductCard>
      </ProductInset>
      <ProductSection>{tr('privacy.messages')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <ProductRow
            title={tr('autoDelete.title')}
            trailing={value(account ? tr(autoDeleteLabel(account.autoDelete)) : undefined)}
            onPress={account ? () => open('/chats/auto-delete' as Href) : undefined}
          />
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('autoDelete.privacyHint')}</ProductHint>
      <ProductSection>{tr('privacy.account')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <ProductRow title={tr('deleteAccount.title')} danger onPress={() => open('/chats/delete-account' as Href)} />
        </ProductCard>
      </ProductInset>
    </ProductPage>
  )
}

/** 已确认 / 待确认 beside 设备与恢复码, once known. */
function EncryptionEntryStatus () {
  const tr = useT()
  const t = useProductTheme()
  const readiness = useEncryptionReadiness()
  if (!readiness)
    return null
  return (
    <Text style={{ fontSize: 15, color: readiness === 'ready' ? t.ok : t.danger }}>
      {tr(readiness === 'ready' ? 'e2ee.entryOn' : 'e2ee.entryOff')}
    </Text>
  )
}
