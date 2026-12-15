import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, Pressable, Text, View } from 'react-native'
import * as Crypto from 'expo-crypto'
import { type Href, useLocalSearchParams, useRouter } from 'expo-router'
import { fetchPublicProfiles } from '../application/account-profile'
import { contactDirectoryEvents, directory } from '../application/directory'
import { useLastSeen } from '../application/last-seen'
import { profile } from '../application/profile'
import { calls, openConversation, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import { admits, type PublicProfile } from '../domain/account-profile'
import type { Person } from '../domain/directory'
import { useT } from '../i18n'
import { storage } from '../infrastructure/storage/storage'
import { lastSeenText } from '../messages/presentation'
import { profileEmail } from '../profile/profile-email'
import { birthdayText, genderLabel } from '../profile/profile-format'
import { ProductPromptField } from '../shared/ProductPromptField'
import { showProductToast } from '../shared/ProductToast'
import { rememberedByKey } from '../shared/remembered'
import { Action, Confirm, Label } from '../shared/shared'
import { useDirectoryEvents } from '../shared/useDirectoryEvents'
import { useTask } from '../shared/useTask'
import {
  ProductAvatar,
  ProductButton,
  ProductCard,
  ProductRow,
  ProductSwitch,
} from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { useProductTheme } from '../ui/theme'
import { ContactIconButton, ContactInset, ContactLayout, ContactSection } from './ContactLayout'

// What each person's page showed last, so it opens again at once (`rememberedByKey`). Saved on the
// device too: the first visit after a cold start stayed on its placeholder over 1.2s, waiting for
// the chat server's part (bio, birthday, gender), and offline about as long (2026-12-12).
const remembered = rememberedByKey<{ person?: Person, extra?: PublicProfile, blocked: boolean }>(100, { name: 'people', storage })

export default function PersonScreen ({ more = false }: { more?: boolean }) {
  const { id } = useLocalSearchParams<{ id: string }>()
  const { session, config } = useOpenIM('session', 'config')
  return session ? (
    <PersonDetails
      key={`${session.userID}:${session.imToken}:${id}`}
      id={id}
      session={session}
      chatURL={config.chat}
      more={more}
    />
  ) : (
    <LoginScreen />
  )
}
function PersonDetails ({ id, session, chatURL, more }: {
  id: string
  session: NonNullable<ReturnType<typeof useOpenIM>['session']>
  chatURL: string
  more: boolean
}) {
  const selfID = session.userID
  const tr = useT()
  const router = useRouter()
  const t = useProductTheme()
  const task = useTask()
  const { run } = task
  const account = `${session.userID}:${session.imToken}`
  const kept = remembered.get(account, id)
  const [person, setPerson] = useState<Person | undefined>(kept?.person)
  const [remark, setRemark] = useState(kept?.person?.remark || '')
  const [editing, setEditing] = useState(false)
  const [blocked, setBlocked] = useState(!!kept?.blocked)
  const [confirm, setConfirm] = useState<'block' | 'delete'>()
  const [loaded, setLoaded] = useState(!!kept)
  // Bio, birthday, gender and privacy choices come from the chat server; without it the page
  // shows what OpenIM has and leaves the server to refuse what it must.
  const [extra, setExtra] = useState<PublicProfile | undefined>(kept?.extra)
  const seen = useLastSeen(id === selfID ? undefined : id)
  const setNotice = showProductToast
  // Whether this visit's read of the person came: the saved one read after it does not replace it.
  const came = useRef(false)
  // Whether the page shows the person yet, from memory, the device or this visit.
  const shownOnce = useRef(!!kept)
  useEffect(() => {
    // Memory as the page opens (`kept`): read here, as the page's later writes to it are no reason
    // to read the saved copy again.
    if (remembered.get(account, id))
      return
    let mounted = true
    void remembered.load(account, id).then(value => {
      if (!mounted || !value || came.current)
        return
      setPerson(value.person)
      setExtra(value.extra)
      setRemark(value.person?.remark || '')
      setBlocked(value.blocked)
      setLoaded(true)
      shownOnce.current = true
    })
    return () => {
      mounted = false
    }
  }, [account, id])
  const refresh = useCallback(
    (quiet = false) =>
      run(async current => {
        // The chat server's part on its own: the person and the blocklist are the SDK's, on the
        // device, and waited for it. The page shows them at once and adds it when it comes; until
        // then, what was last shown of it.
        let latestExtra = remembered.get(account, id)?.extra
        const extraRead = fetchPublicProfiles(session, chatURL, [id]).then(found => {
          latestExtra = found.find(item => item.userID === id)
          if (!current())
            return
          setExtra(latestExtra)
          const last = remembered.get(account, id)
          if (last)
            remembered.set(account, id, { ...last, extra: latestExtra })
        }, () => {})
        const [user, list] = await Promise.all([profile.person(id), profile.blacklist()])
        // Never seen before, the server's part gets a moment, so that its card is in the page as it
        // slides in rather than pushing the rows down after.
        if (!shownOnce.current)
          await Promise.race([extraRead, new Promise(resolve => setTimeout(resolve, 400))])
        if (current()) {
          const shown = { person: user, extra: latestExtra, blocked: list.some(item => item.userID === id) }
          came.current = true
          remembered.set(account, id, shown)
          setPerson(shown.person)
          setExtra(shown.extra)
          setRemark(user?.remark || '')
          setBlocked(shown.blocked)
          setLoaded(true)
          shownOnce.current = true
        }
      }, { quiet }),
    [id, run, session, chatURL, account]
  )
  useDirectoryEvents(contactDirectoryEvents, refresh, task.busy)
  useEffect(() => {
    void refresh(true)
  }, [refresh])
  const self = id === selfID
  const name = person?.remark || person?.nickname || id
  const value = (text: string) => (
    <Text selectable style={{ color: t.text2, fontSize: 15, maxWidth: '58%' }}>
      {text}
    </Text>
  )
  const startMessage = () => {
    void run(async current => {
      const conversationID = await openConversation(id)
      if (current())
        router.push(`/chats/${encodeURIComponent(conversationID)}` as Href)
    })
  }
  const disabled = task.busy || self || blocked
  return (
    <ContactLayout
      title={more ? name : ''}
      {...task}
      // What this page shows depends on whether this is a friend, so it waits whole, behind a
      // placeholder drawn to its header and grouped cards (or just the cards on 更多).
      initialLoading={!task.hasSucceeded && !loaded}
      skeleton={more ? 'settings' : 'profile'}
      onRetry={() => {
        void refresh()
      }}
      right={
        !more && !self ? (
          <ContactIconButton
            name='more'
            label={tr('common.more')}
            onPress={() => router.push(`/chats/people/${encodeURIComponent(id)}/more` as Href)}
          />
        ) : undefined
      }
    >
      {loaded && !person && <Label>{tr('addFriend.notFound')}</Label>}
      {!!task.error && (
        <Action
          title={tr('common.refresh')}
          disabled={task.busy}
          onPress={() => {
            void refresh()
          }}
        />
      )}
      {person &&
        (more ? (
          <>
            <View style={{ height: 12 }} />
            <ContactInset>
              <View>
                <ProductCard>
                  <ProductRow
                    title={person.isFriend ? tr('contacts.setRemark') : tr('person.remark')}
                    trailing={value(person.isFriend ? person.remark || tr('person.notSet') : tr('person.friendsOnly'))}
                    onPress={
                      person.isFriend && !self && !task.busy ? () => setEditing(true) : undefined
                    }
                  />
                </ProductCard>
                {person.isFriend && (
                  <Text
                    style={{
                      color: t.text2,
                      fontSize: 13,
                      lineHeight: 19,
                      paddingHorizontal: 16,
                      paddingTop: 8,
                    }}
                  >
                    {tr('person.remarkHint')}
                  </Text>
                )}
              </View>
              <View style={{ marginTop: 0 }}>
                <ProductCard>
                  <ProductRow
                    title={tr('person.block')}
                    trailing={
                      <ProductSwitch
                        accessibilityLabel={tr('person.block')}
                        disabled={task.busy || self}
                        value={blocked}
                        onValueChange={value => {
                          if (value)
                            setConfirm('block')
                          else
                            void run(async current => {
                              await profile.block(id, false)
                              if (current()) {
                                setBlocked(false)
                                setNotice(tr('person.unblocked'))
                              }
                            })
                        }}
                      />
                    }
                  />
                </ProductCard>
              </View>
              {person.isFriend && !self && (
                <View style={{ marginTop: 0 }}>
                  <ProductCard>
                    <ProductRow
                      title={tr('contacts.deleteFriend')}
                      danger
                      centered
                      onPress={!task.busy ? () => setConfirm('delete') : undefined}
                    />
                  </ProductCard>
                </View>
              )}
            </ContactInset>
          </>
        ) : (
          <>
            <View
              style={{
                alignItems: 'center',
                paddingTop: 20,
                paddingHorizontal: 24,
                paddingBottom: 4,
              }}
            >
              <ProductAvatar id={id} title={name} uri={person.faceURL} size={96} />
              <Text
                style={{
                  color: t.text,
                  fontSize: 24,
                  lineHeight: 30,
                  letterSpacing: -0.3,
                  fontWeight: '700',
                  marginTop: 16,
                  textAlign: 'center',
                }}
              >
                {name}
              </Text>
              <Text
                selectable
                style={{ color: t.text2, fontSize: 14, lineHeight: 20, marginTop: 4, textAlign: 'center' }}
              >
                {tr('common.idLabel', { id })}
              </Text>
              {/* null: asked, not answered yet. The line keeps its place meanwhile, as the chat's
                  header does: put in when the answer came, it pushed the page below it down. */}
              {seen !== undefined && (
                <Text style={{ color: seen?.online ? t.ok : t.text2, fontSize: 14, lineHeight: 20, marginTop: 2, textAlign: 'center' }}>
                  {seen ? lastSeenText(seen, tr) : ' '}
                </Text>
              )}
            </View>
            {!self && (
              <View
                style={{
                  flexDirection: 'row',
                  justifyContent: 'center',
                  gap: 12,
                  marginTop: 22,
                  marginHorizontal: 16,
                }}
              >
                <ProfileAction
                  icon='chat'
                  title={tr('contacts.message')}
                  disabled={disabled}
                  onPress={startMessage}
                />
                <ProfileAction
                  icon='phone'
                  title={tr('contacts.call')}
                  disabled={disabled}
                  onPress={() => {
                    // The server refuses too; asking first spares a call screen that only fails.
                    if (extra && !admits(extra.allowCall, !!person.isFriend)) {
                      showProductToast(tr('serverError.20207'))
                      return
                    }
                    void run(async () => {
                      await calls.start(id, name, `imcall-${Crypto.randomUUID()}`)
                    })
                  }}
                />
              </View>
            )}
            <ContactSection>{tr('person.basicInfo')}</ContactSection>
            <ContactInset>
              <ProductCard>
                <ProductRow title={tr('person.nickname')} trailing={value(person.nickname || id)} />
                {person.isFriend && (
                  <ProductRow title={tr('person.remark')} trailing={value(person.remark || tr('person.notSet'))} />
                )}
                <ProductRow title={tr('person.userID')} trailing={value(id)} />
                {self && <ProductRow title={tr('person.email')} trailing={value(profileEmail(person))} />}
                {!self && person.isFriend && Platform.OS !== 'web' && (
                  <ProductRow title={tr('e2ee.safetyCode')} onPress={() =>
                    router.push(`/chats/security-check/${encodeURIComponent(id)}` as Href)
                  }
                  />
                )}
              </ProductCard>
              {!!extra && (!!extra.bio || !!extra.birth || !!extra.gender) && (
                <ProductCard>
                  {!!extra.bio && <ProductRow title={tr('profile.bio')} subtitle={extra.bio} chevron={false} />}
                  {!!extra.birth && <ProductRow title={tr('profile.birthday')} trailing={value(birthdayText(extra.birth, tr, self))} />}
                  {!!extra.gender && <ProductRow title={tr('profile.gender')} trailing={value(tr(genderLabel(extra.gender)))} />}
                </ProductCard>
              )}
              {blocked && (
                <Text style={{ color: t.text2 }}>{tr('person.blockedNotice')}</Text>
              )}
              {!self && !person.isFriend && (
                <View style={{ marginTop: 0 }}>
                  <ProductButton
                    variant='soft'
                    title={extra && !extra.allowAddFriend ? tr('person.noFriendRequests') : tr('person.addToContacts')}
                    disabled={task.busy || (!!extra && !extra.allowAddFriend)}
                    onPress={() =>
                      router.push({ pathname: '/chats/add-friend', params: { id } } as Href)
                    }
                  />
                </View>
              )}
            </ContactInset>
          </>
        ))}
      {editing && (
        <Confirm
          title={tr('contacts.setRemark')}
          message=''
          confirmLabel={tr('common.ok')}
          danger={false}
          busy={task.busy}
          error={task.error}
          onCancel={() => setEditing(false)}
          onConfirm={() => {
            void run(async current => {
              await profile.remark(id, remark)
              if (current()) {
                setPerson(user => user && { ...user, remark: remark.trim() })
                setNotice(tr('person.remarkSaved'))
                setEditing(false)
              }
            })
          }}
        >
          <ProductPromptField
            accessibilityLabel={tr('contacts.remark')}
            placeholder={tr('contacts.remarkClearHint')}
            value={remark}
            onChangeText={setRemark}
            editable={!task.busy}
          />
        </Confirm>
      )}
      {confirm && (
        <Confirm
          title={confirm === 'delete' ? tr('contacts.deleteFriendTitle', { name }) : tr('person.blockTitle')}
          confirmLabel={confirm === 'delete' ? tr('contacts.removeConfirm') : tr('person.blockConfirm')}
          error={task.error}
          message={
            confirm === 'delete'
              ? tr('contacts.deleteFriendMessage')
              : tr('person.blockMessage')
          }
          busy={task.busy}
          onCancel={() => setConfirm(undefined)}
          onConfirm={() => {
            void run(async current => {
              if (confirm === 'delete')
                await directory.removeFriend(id)
              else
                await profile.block(id, !blocked)
              if (!current())
                return
              setConfirm(undefined)
              if (confirm === 'delete') {
                setNotice(tr('person.deleted'))
                if (router.canGoBack())
                  router.dismiss(2)
                else
                  router.replace('/(tabs)/contacts')
              } else {
                setBlocked(!blocked)
                setNotice(blocked ? tr('person.unblocked') : tr('person.blocked'))
              }
            })
          }}
        />
      )}
    </ContactLayout>
  )
}
function ProfileAction ({
  icon,
  title,
  disabled,
  onPress,
}: {
  icon: 'chat' | 'phone'
  title: string
  disabled: boolean
  onPress: () => void
}) {
  const t = useProductTheme()
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: 1,
        maxWidth: 168,
        height: 64,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        backgroundColor: t.surface,
        opacity: disabled ? 0.4 : 1,
      }}
    >
      <ProductIcon name={icon} size={24} color={t.accent} />
      <Text style={{ color: t.accent, fontSize: 12.5, fontWeight: '500' }}>{title}</Text>
    </Pressable>
  )
}
