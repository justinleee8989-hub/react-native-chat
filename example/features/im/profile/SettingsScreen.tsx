import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Text, View } from 'react-native'
import { Href, useLocalSearchParams, useRouter } from 'expo-router'
import { fetchAccountProfile, keptAccountProfile, updateAccountProfile, useKeptAccountProfile } from '../application/account-profile'
import { profile } from '../application/profile'
import { chooseAvatar } from '../application/profile-avatar'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { audiences, bioMaxLength, type AccountProfile, type Audience, type AccountProfilePatch, type Gender } from '../domain/account-profile'
import type { Person } from '../domain/directory'
import type { SelfProfile } from '../domain/profile'
import { HeaderAction, SettingField, SettingValue, ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { showProductToast } from '../shared/ProductToast'
import { rememberedValue } from '../shared/remembered'
import { useRememberedLoad } from '../shared/useRemembered'
import { useTask } from '../shared/useTask'
import { BirthdayPicker } from '../ui/BirthdayPicker'
import {
  ProductAvatar,
  ProductButton,
  ProductCard,
  ProductRow,
  ProductSheet,
} from '../ui/primitives'
import { ProductPage, ProductEmpty, ProductInset, ProductSection } from '../ui/ProductPage'
import { ProductSkeleton } from '../ui/ProductSkeleton'
import { useProductTheme } from '../ui/theme'
import PasswordForm from './PasswordForm'
import { profileEmail } from './profile-email'
import { audienceLabel, birthdayText, genderLabel } from './profile-format'

// What the page loaded last, so that it opens again filled instead of with empty fields and a
// grey avatar, which the profile replaced in the middle of the page sliding in. Saved on the device
// too: the first visit after a cold start, and offline, show the last values (the email, bio,
// birthday and gender are the chat server's, kept with the account's settings: `keptAccountProfile`).
// A change made here is kept in it as made.
type Kept = { user: SelfProfile, list: Person[] }
const remembered = rememberedValue<Kept>({ name: 'settings', storage })

export default function SettingsScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <Settings key={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} /> : <LoginScreen />
}
function Settings ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const router = useRouter()
  const t = useProductTheme()
  const [avatarMenu, setAvatarMenu] = useState(false)
  const { section } = useLocalSearchParams<{ section?: string }>()
  const show = (name: string) => !section || section === name
  const titles: Record<string, string> = {
    profile: tr('settings.profile'),
    privacy: tr('privacy.blocked'),
    security: tr('password.title'),
  }
  const task = useTask()
  const { run } = task
  const keptKey = `${session.userID}:${session.imToken}`
  const [kept, setKept] = useState(() => remembered.get(keptKey))
  const [self, setSelf] = useState<SelfProfile | undefined>(kept?.user)
  const [nickname, setNickname] = useState(kept?.user.nickname || '')
  const [faceURL, setFaceURL] = useState(kept?.user.faceURL || '')
  const [blocked, setBlocked] = useState<Person[]>(kept?.list ?? [])
  // Bio, birthday and gender live on the chat server; without it the rest still works.
  const [keptExtra] = useState(() => keptAccountProfile(session))
  const [account, setAccount] = useState<AccountProfile | undefined>(keptExtra)
  const [bio, setBio] = useState(keptExtra?.bio || '')
  const [birth, setBirth] = useState(keptExtra?.birth || 0)
  const [gender, setGender] = useState<Gender>(keptExtra?.gender || 0)
  const [birthMenu, setBirthMenu] = useState(false)
  const [genderMenu, setGenderMenu] = useState(false)
  const [birthVisibility, setBirthVisibility] = useState<Audience>(keptExtra?.birthVisibility || audiences.friends)
  const [visibilityMenu, setVisibilityMenu] = useState(false)
  // Whether the chat server was asked and did not answer: only then is its part said unavailable,
  // not while it is still being read (it was, during every load).
  const [extraFailed, setExtraFailed] = useState(false)
  const setNotice = showProductToast
  /** A change made here, into what is kept. */
  const keep = useCallback((change: (last: Kept) => Kept) => {
    const last = remembered.get(keptKey)
    if (last)
      remembered.set(keptKey, change(last))
  }, [keptKey])
  // The chat server's values as shown, so that one read after the user began editing does not undo it.
  const shownExtra = useRef(keptExtra)
  const showExtra = useCallback((extra: AccountProfile) => {
    const before = shownExtra.current
    shownExtra.current = extra
    setAccount(extra)
    setBio(value => value === (before?.bio || '') ? extra.bio || '' : value)
    setBirth(value => value === (before?.birth || 0) ? extra.birth || 0 : value)
    setGender(value => value === (before?.gender || 0) ? extra.gender || 0 : value)
    setBirthVisibility(value => value === (before?.birthVisibility || audiences.friends) ? extra.birthVisibility || audiences.friends : value)
  }, [])
  // The SDK's values as shown: with a kept profile the page is editable at once, and a read that
  // comes while the user types does not undo the name they are typing (as `shownExtra`).
  const shownUser = useRef(kept?.user)
  const showUser = useCallback((user: SelfProfile) => {
    const before = shownUser.current
    shownUser.current = user
    setSelf(user)
    setNickname(value => value === (before?.nickname || '') ? user.nickname || '' : value)
    setFaceURL(value => value === (before?.faceURL || '') ? user.faceURL || '' : value)
  }, [])
  // Whether the SDK's read came: the saved values read after it do not replace it.
  const came = useRef(false)
  useRememberedLoad(remembered, keptKey, value => {
    setKept(value)
    if (!came.current) {
      showUser(value.user)
      setBlocked(value.list)
    }
  })
  useKeptAccountProfile(session, extra => {
    if (!shownExtra.current)
      showExtra(extra)
  })
  const refresh = useCallback(
    (quiet = false) =>
      run(async current => {
        // The SDK's own first, from the device. The chat server's parts (the email; bio, birthday
        // and gender) each follow as they come: the page waited for them all, and offline showed
        // empty fields and said they could not be read (2026-12-12).
        // Settled at once, so that a failure while the SDK is read is not left unhandled.
        const withEmail = profile.self({ session, baseURL: chatURL }).catch(() => undefined)
        // Shown as it comes, whether or not the SDK's read below succeeds.
        void fetchAccountProfile(session, chatURL).then(extra => {
          if (!current())
            return
          setExtraFailed(false)
          showExtra(extra)
        }, () => {
          if (current())
            setExtraFailed(true)
        })
        const [local, list] = await Promise.all([profile.self(), profile.blacklist()])
        if (!current())
          return
        const last = remembered.get(keptKey)
        const user: SelfProfile = { ...local, email: last?.user.email }
        came.current = true
        showUser(user)
        setBlocked(list)
        remembered.set(keptKey, { user, list })
        void withEmail.then(full => {
          const email = full?.email
          if (!current() || !email)
            return
          setSelf(shown => shown && { ...shown, email })
          keep(kept => ({ ...kept, user: { ...kept.user, email } }))
        })
      }, { quiet }),
    [run, session, chatURL, keptKey, showUser, showExtra, keep]
  )
  useEffect(() => {
    void refresh(true)
  }, [refresh])
  // The blocklist shown is a read of it: this visit's, or the last one kept.
  const listKnown = task.hasSucceeded || !!kept
  const pickAvatar = (source: 'library' | 'camera') => {
    setAvatarMenu(false)
    void run(async current => {
      const url = await chooseAvatar(current, source)
      if (!url || !current() || !self)
        return
      await profile.updateSelf(self.nickname || self.userID, url)
      keep(kept => ({ ...kept, user: { ...kept.user, faceURL: url } }))
      if (current()) {
        setFaceURL(url)
        setSelf(user => user && { ...user, faceURL: url })
        setNotice(tr('settings.avatarSaved'))
      }
    })
  }
  const accountPatch: AccountProfilePatch = {}
  if (account && bio.trim() !== account.bio)
    accountPatch.bio = bio.trim()
  if (account && birth !== account.birth)
    accountPatch.birth = birth
  if (account && gender !== account.gender)
    accountPatch.gender = gender
  if (account && birthVisibility !== account.birthVisibility)
    accountPatch.birthVisibility = birthVisibility
  const nameChanged = !!self && (nickname.trim() !== self.nickname || faceURL.trim() !== (self.faceURL || ''))
  const changed = nameChanged || Object.keys(accountPatch).length > 0
  const save = () => {
    void run(async current => {
      if (Object.keys(accountPatch).length)
        await updateAccountProfile(session, chatURL, accountPatch)
      if (nameChanged)
        await profile.updateSelf(nickname, faceURL)
      keep(kept => ({
        ...kept,
        user: nameChanged ? { ...kept.user, nickname: nickname.trim(), faceURL: faceURL.trim() } : kept.user,
      }))
      if (current()) {
        setSelf(user => user && { ...user, nickname: nickname.trim(), faceURL: faceURL.trim() })
        setNotice(tr('settings.saved'))
        if (router.canGoBack())
          router.back()
        else
          router.replace('/(tabs)/me')
      }
    })
  }
  return (
    <ProductPage
      backHref={section === 'privacy' || section === 'security' ? '/chats/privacy' : '/(tabs)/me'}
      title={titles[section || ''] || tr('settings.title')}
      {...task}
      // The sections are there from the first frame; only the values and the blacklist wait.
      loading={!task.hasSucceeded && !kept}
      onRetry={() => {
        void refresh()
      }}
      right={
        show('profile') ? (
          <HeaderAction
            title={tr('common.save')}
            disabled={task.busy || !self || !nickname.trim() || !changed}
            onPress={save}
          />
        ) : undefined
      }
    >
      {avatarMenu && (
        <ProductSheet
          onClose={() => setAvatarMenu(false)}
          items={[
            { title: tr('wallpaper.choosePhoto'), onPress: () => pickAvatar('library') },
            { title: tr('settings.takePhoto'), onPress: () => pickAvatar('camera') },
          ]}
        />
      )}
      {birthMenu && (
        <BirthdayPicker
          value={birth}
          onClose={() => setBirthMenu(false)}
          onClear={birth ? () => {
            setBirth(0)
            setBirthMenu(false)
          } : undefined}
          onPick={value => {
            setBirth(value)
            setBirthMenu(false)
          }}
        />
      )}
      {visibilityMenu && (
        <ProductSheet
          title={tr('privacy.birthVisibility')}
          onClose={() => setVisibilityMenu(false)}
          items={[audiences.everyone, audiences.friends, audiences.nobody].map(value => ({
            key: String(value),
            title: tr(audienceLabel(value)),
            onPress: () => {
              setBirthVisibility(value)
              setVisibilityMenu(false)
            },
          }))}
        />
      )}
      {genderMenu && (
        <ProductSheet
          title={tr('profile.gender')}
          onClose={() => setGenderMenu(false)}
          items={([1, 2, 0] as Gender[]).map(value => ({
            key: String(value),
            title: tr(genderLabel(value)),
            onPress: () => {
              setGender(value)
              setGenderMenu(false)
            },
          }))}
        />
      )}
      {show('profile') && (
        <>
          <View style={{ alignItems: 'center', paddingTop: 20, paddingBottom: 20 }}>
            {self ? (
              <ProductAvatar
                id={self.userID}
                title={self.nickname || self.userID}
                uri={self.faceURL}
                size={96}
              />
            ) : (
              <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: t.surface2 }} />
            )}
            <View style={{ marginTop: 8 }}>
              <HeaderAction
                title={tr('settings.changeAvatar')}
                disabled={task.busy || !self}
                onPress={() => setAvatarMenu(true)}
              />
            </View>
          </View>
          <ProductInset>
            <ProductCard>
              <SettingField
                editable={!task.busy}
                label={tr('person.nickname')}
                value={nickname}
                onChangeText={setNickname}
                placeholder={tr('settings.nicknamePlaceholder')}
              />
              <SettingValue label={tr('person.userID')} value={self?.userID} />
              <SettingValue label={tr('person.email')} value={profileEmail(self)} />
            </ProductCard>
          </ProductInset>
          <ProductHint>{tr('settings.idEmailFixed')}</ProductHint>
          <ProductInset>
            <ProductCard>
              <SettingField
                editable={!task.busy && !!account}
                label={tr('profile.bio')}
                value={bio}
                onChangeText={value => setBio(value.slice(0, bioMaxLength))}
                maxLength={bioMaxLength}
                multiline
                placeholder={tr('profile.bioPlaceholder')}
              />
              <ProductRow
                title={tr('profile.birthday')}
                onPress={task.busy || !account ? undefined : () => setBirthMenu(true)}
                trailing={<Text style={{ color: t.text2, fontSize: 15 }}>{birth ? birthdayText(birth, tr, true) : tr('profile.notSet')}</Text>}
              />
              <ProductRow
                title={tr('privacy.birthVisibility')}
                onPress={task.busy || !account ? undefined : () => setVisibilityMenu(true)}
                trailing={account ? <Text style={{ color: t.text2, fontSize: 15 }}>{tr(audienceLabel(birthVisibility))}</Text> : undefined}
              />
              <ProductRow
                title={tr('profile.gender')}
                onPress={task.busy || !account ? undefined : () => setGenderMenu(true)}
                trailing={<Text style={{ color: t.text2, fontSize: 15 }}>{tr(genderLabel(gender))}</Text>}
              />
            </ProductCard>
          </ProductInset>
          <ProductHint>
            {account || !extraFailed ? tr('profile.bioHint', { count: bio.length, max: bioMaxLength }) : tr('profile.extraUnavailable')}
          </ProductHint>
        </>
      )}
      {show('privacy') && (
        <>
          <ProductSection>{tr('settings.blocklist', { count: listKnown ? ` · ${blocked.length}` : '' })}</ProductSection>
          <ProductInset>
            <ProductCard>
              {!listKnown && !task.error && <ProductSkeleton kind='list' rows={2} small />}
              {listKnown && !blocked.length && (!!kept || !task.busy) && <ProductEmpty title={tr('settings.noBlocked')} />}
              {blocked.map(person => (
                <ProductRow
                  trailingInteractive
                  chevron={false}
                  key={person.userID}
                  title={person.nickname || person.userID}
                  subtitle={tr('common.idLabel', { id: person.userID })}
                  leading={
                    <ProductAvatar
                      id={person.userID}
                      title={person.nickname || person.userID}
                      uri={person.faceURL}
                      size={40}
                    />
                  }
                  onPress={() =>
                    router.push(`/chats/people/${encodeURIComponent(person.userID)}` as Href)
                  }
                  trailing={
                    <ProductButton
                      compact
                      variant='gray'
                      title={tr('settings.unblock')}
                      disabled={task.busy}
                      onPress={() => {
                        void run(async current => {
                          await profile.block(person.userID, false)
                          keep(kept => ({ ...kept, list: kept.list.filter(item => item.userID !== person.userID) }))
                          if (current()) {
                            setBlocked(items =>
                              items.filter(item => item.userID !== person.userID)
                            )
                            setNotice(tr('person.unblocked'))
                          }
                        })
                      }}
                    />
                  }
                />
              ))}
            </ProductCard>
          </ProductInset>
          <ProductHint>
            {tr('settings.blockHint')}
          </ProductHint>
        </>
      )}
      {show('security') && <PasswordForm />}
    </ProductPage>
  )
}

