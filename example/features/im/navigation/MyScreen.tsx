import React, { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { Href, useFocusEffect, useRouter } from 'expo-router'
import { fetchAccountProfile } from '../application/account-profile'
import { useAppLock } from '../application/app-lock'
import { setNoticeGlobalMuted } from '../application/in-app-notice'
import { profile } from '../application/profile'
import { logout, openConversation, rememberAccountProfile, switchAccount, useOpenIM } from '../application/store'
import { useUpdateDeferred } from '../application/update-notice'
import type { SelfProfile } from '../domain/profile'
import { maxAccounts } from '../domain/saved-accounts'
import { ProductHint } from '../groups/group-ui'
import { languageNames, useLanguage, useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { useEncryptionReadiness } from '../profile/encryption-readiness'
import { appName, appVersion } from '../shared/app-info'
import { rememberedValue } from '../shared/remembered'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { useProductLayout } from '../ui/preferences'
import { ProductAvatar, ProductCard, ProductRow } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductSection } from '../ui/ProductPage'
import { ProductIconButton, ProductPage } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { useMasterNavigation } from './DesktopNavigation'

// Kept so that the page, mounted again on PC as navigation moves in and out of 我的, starts filled.
// Saved on the device too: offline after a cold start, the card still shows who is signed in.
const remembered = rememberedValue<{ self: SelfProfile, bio?: string }>({ name: 'me', storage })

export default function MyScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? (
    <MyAccount key={`${session.userID}:${session.imToken}`} account={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} />
  ) : null
}
function MyAccount ({ session, chatURL, account }: {
  session: NonNullable<ReturnType<typeof useOpenIM>['session']>
  chatURL: string
  account: string
}) {
  const userID = session.userID
  const tr = useT()
  const language = useLanguage()
  const t = useProductTheme()
  const updateDeferred = useUpdateDeferred()
  const encryption = useEncryptionReadiness()
  const { desktop } = useProductLayout()
  const router = useRouter()
  const openMaster = useMasterNavigation()
  const { busy, accounts = [] } = useOpenIM('busy', 'accounts')
  const task = useTask()
  const signOut = useTask()
  const { run } = task
  const [self, setSelf] = useState<SelfProfile | undefined>(() => remembered.get(account)?.self)
  const [bio, setBio] = useState(() => remembered.get(account)?.bio || '')
  useEffect(() => {
    if (remembered.get(account))
      return
    // What a refresh read while the device was read wins (`load`).
    void remembered.load(account).then(value => {
      if (!value)
        return
      setSelf(value.self)
      setBio(value.bio || '')
    })
  }, [account])
  const [confirmLogout, setConfirmLogout] = useState(false)
  const lock = useAppLock()
  const refresh = useCallback((quiet = false) => run(async current => {
    const [result, extra] = await Promise.all([
      profile.self(),
      // The bio lives on the chat server; the card does without it.
      fetchAccountProfile(session, chatURL).catch(() => undefined),
    ])
    setNoticeGlobalMuted(result.globalRecvMsgOpt === 2)
    if (current()) {
      setSelf(result)
      setBio(extra?.bio || '')
      rememberAccountProfile(userID, result.nickname || '', result.faceURL)
      remembered.set(account, { self: result, bio: extra?.bio })
    }
  }, { quiet }), [run, account, session, chatURL, userID])
  // Quiet: the page already shows the profile, or its placeholders the first time.
  useFocusEffect(useCallback(() => {
    void refresh(true)
  }, [refresh]))
  return (
    // A phone opens on the profile card; PC keeps the title, as every master list there has one.
    <ProductPage title={tr('tab.me')} root headerHidden={!desktop} {...task} loading={!task.hasSucceeded && !self} onRetry={() => {
      void refresh()
    }}
    >
      <View style={{ marginHorizontal: desktop ? 12 : 16, marginTop: desktop ? 12 : 20, gap: 12 }}>
        <ProductCard>
          <ProductRow
            big
            title={self?.nickname || userID}
            subtitle={bio ? `${tr('common.idLabel', { id: userID })}\n${bio}` : tr('common.idLabel', { id: userID })}
            leading={
              <ProductAvatar
                id={userID}
                title={self?.nickname || userID}
                uri={self?.faceURL}
                size={64}
              />
            }
            onPress={() => openMaster('/chats/settings?section=profile' as Href)}
            trailingInteractive
            trailing={
              <ProductIconButton name='qr' label={tr('me.myQRCode')} onPress={() => openMaster('/chats/my-qr' as Href)} />
            }
          />
        </ProductCard>
        <ProductCard>
          <ProductRow
            title={tr('saved.title')}
            onPress={() => {
              void run(async current => {
                const id = await openConversation(userID)
                // Through `openMaster`, as every page here: a bare push landed on the conversation
                // the chat list had prepared off-screen (a group) instead of this one.
                if (current())
                  openMaster(`/chats/${encodeURIComponent(id)}` as Href)
              })
            }}
          />
          <ProductRow
            title={tr('devices.title')}
            onPress={() => openMaster('/chats/devices' as Href)}
          />
        </ProductCard>
        <ProductCard>
          <ProductRow
            title={tr('me.notifications')}
            trailing={
              self?.globalRecvMsgOpt === 2 ? (
                <Text style={{ color: t.text2, fontSize: 15 }}>{tr('me.doNotDisturb')}</Text>
              ) : undefined
            }
            onPress={() => openMaster('/chats/notifications' as Href)}
          />
          <ProductRow
            title={tr('me.privacySecurity')}
            // 本设备待确认 comes first: this device cannot read chats until it is confirmed.
            trailing={
              encryption && encryption !== 'ready' ? (
                <Text style={{ color: t.danger, fontSize: 15 }}>{tr('e2ee.myOff')}</Text>
              ) : lock.settings ? (
                <Text style={{ color: t.text2, fontSize: 15 }}>{tr('me.lockOn')}</Text>
              ) : undefined
            }
            onPress={() => openMaster('/chats/privacy' as Href)}
          />
          <ProductRow
            title={tr('storage.title')}
            onPress={() => openMaster('/chats/storage' as Href)}
          />
        </ProductCard>
        <ProductCard>
          <ProductRow
            title={tr('me.appearance')}
            onPress={() => openMaster('/chats/appearance' as Href)}
          />
          <ProductRow
            title={tr('language.title')}
            trailing={<Text style={{ color: t.text2, fontSize: 15 }}>{languageNames[language]}</Text>}
            onPress={() => openMaster('/chats/language' as Href)}
          />
        </ProductCard>
        <ProductCard>
          <ProductRow
            title={tr('help.title')}
            onPress={() => openMaster('/chats/help' as Href)}
          />
          <ProductRow
            title={tr('about.title', { name: appName })}
            // The dot is a picture: say it.
            accessibilityLabel={updateDeferred ? `${tr('about.title', { name: appName })}, ${tr('about.updateDot')}, ${appVersion}` : undefined}
            trailing={(
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                {updateDeferred && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: t.danger }} />}
                <Text style={{ color: t.text2, fontSize: 15 }}>{appVersion}</Text>
              </View>
            )}
            onPress={() => openMaster('/chats/about' as Href)}
          />
        </ProductCard>
        {/* Out to the page's edges, where a section's title and hint line up. */}
        <View style={{ marginHorizontal: desktop ? -12 : -16, marginTop: -12 }}>
          <ProductSection>{tr('accounts.title')}</ProductSection>
          <View style={{ marginHorizontal: desktop ? 12 : 16 }}><ProductCard>
            {accounts.map(item => {
              const id = item.session.userID
              const name = id === userID ? self?.nickname || item.name || id : item.name || id
              return (
                <ProductRow
                  key={id}
                  leading={<ProductAvatar id={id} title={name} uri={id === userID ? self?.faceURL || item.faceURL : item.faceURL} size={34} />}
                  title={name}
                  subtitle={item.account || tr('common.idLabel', { id })}
                  chevron={false}
                  trailing={id === userID ? <ProductIcon name='check' size={20} color={t.accent} /> : undefined}
                  onPress={id === userID || busy ? undefined : () => {
                    void switchAccount(id)
                  }}
                />
              )
            })}
            {accounts.length < maxAccounts && (
              <ProductRow
                leading={(
                  <View style={{ width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: t.accentWeak }}>
                    <ProductIcon name='plus' size={18} color={t.accent} />
                  </View>
                )}
                title={tr('accounts.add')}
                chevron={false}
                onPress={busy ? undefined : () => router.push('/chats/add-account' as Href)}
              />
            )}
          </ProductCard></View>
          <ProductHint>{tr('accounts.hint', { count: maxAccounts })}</ProductHint>
        </View>
        <ProductCard>
          <ProductRow
            title={tr('me.signOut')}
            danger
            centered
            onPress={() => {
              if (!busy)
                setConfirmLogout(true)
            }}
          />
        </ProductCard>
      </View>
      {confirmLogout && (
        <Confirm
          title={tr('me.signOutConfirmTitle')}
          message={tr('me.signOutConfirmMessage')}
          confirmLabel={tr('me.signOutConfirm')}
          busy={busy || signOut.busy}
          error={signOut.error}
          onCancel={() => setConfirmLogout(false)}
          onConfirm={() => {
            // With another account signed in here, the app goes on with it.
            void signOut.run(async () => {
              const switched = await logout()
              if (switched)
                setConfirmLogout(false)
              else
                router.replace('/auth/login' as Href)
            })
          }}
        />
      )}
    </ProductPage>
  )
}
