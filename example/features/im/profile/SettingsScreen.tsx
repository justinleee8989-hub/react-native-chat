import React, { useCallback, useEffect, useState } from 'react'
import { Text, View } from 'react-native'
import { Href, useLocalSearchParams, useRouter } from 'expo-router'
import { fetchAccountProfile, updateAccountProfile } from '../application/account-profile'
import { profile } from '../application/profile'
import { chooseAvatar } from '../application/profile-avatar'
import { useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { audiences, bioMaxLength, type AccountProfile, type Audience, type AccountProfilePatch, type Gender } from '../domain/account-profile'
import type { Person } from '../domain/directory'
import type { SelfProfile } from '../domain/profile'
import { HeaderAction, SettingField, ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { showProductToast } from '../shared/ProductToast'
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

export default function SettingsScreen () {
  const { session, config } = useOpenIM()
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
  const [self, setSelf] = useState<SelfProfile>()
  const [nickname, setNickname] = useState('')
  const [faceURL, setFaceURL] = useState('')
  const [blocked, setBlocked] = useState<Person[]>([])
  // Bio, birthday and gender live on the chat server; without it the rest still works.
  const [account, setAccount] = useState<AccountProfile>()
  const [bio, setBio] = useState('')
  const [birth, setBirth] = useState(0)
  const [gender, setGender] = useState<Gender>(0)
  const [birthMenu, setBirthMenu] = useState(false)
  const [genderMenu, setGenderMenu] = useState(false)
  const [birthVisibility, setBirthVisibility] = useState<Audience>(audiences.friends)
  const [visibilityMenu, setVisibilityMenu] = useState(false)
  const setNotice = showProductToast
  const refresh = useCallback(
    (quiet = false) =>
      run(async current => {
        const [user, list, extra] = await Promise.all([
          profile.self({ session, baseURL: chatURL }),
          profile.blacklist(),
          fetchAccountProfile(session, chatURL).catch(() => undefined),
        ])
        if (current()) {
          setSelf(user)
          setNickname(user.nickname || '')
          setFaceURL(user.faceURL || '')
          setBlocked(list)
          setAccount(extra)
          setBio(extra?.bio || '')
          setBirth(extra?.birth || 0)
          setGender(extra?.gender || 0)
          setBirthVisibility(extra?.birthVisibility || audiences.friends)
        }
      }, { quiet }),
    [run, session, chatURL]
  )
  useEffect(() => {
    void refresh(true)
  }, [refresh])
  const pickAvatar = (source: 'library' | 'camera') => {
    setAvatarMenu(false)
    void run(async current => {
      const url = await chooseAvatar(current, source)
      if (!url || !current() || !self)
        return
      await profile.updateSelf(self.nickname || self.userID, url)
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
      loading={!task.hasSucceeded}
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
              <ProductRow
                title={tr('person.userID')}
                trailing={
                  <Text
                    selectable
                    numberOfLines={1}
                    style={{ color: t.text2, fontSize: 15, maxWidth: '58%' }}
                  >
                    {self?.userID}
                  </Text>
                }
              />
              <ProductRow
                title={tr('person.email')}
                trailing={
                  <Text selectable style={{ color: t.text2, fontSize: 15, maxWidth: '58%' }}>
                    {profileEmail(self)}
                  </Text>
                }
              />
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
            {account ? tr('profile.bioHint', { count: bio.length, max: bioMaxLength }) : tr('profile.extraUnavailable')}
          </ProductHint>
        </>
      )}
      {show('privacy') && (
        <>
          <ProductSection>{tr('settings.blocklist', { count: task.hasSucceeded ? ` · ${blocked.length}` : '' })}</ProductSection>
          <ProductInset>
            <ProductCard>
              {!task.hasSucceeded && !task.error && <ProductSkeleton kind='list' rows={2} small />}
              {task.hasSucceeded && !blocked.length && !task.busy && <ProductEmpty title={tr('settings.noBlocked')} />}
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
