import React, { useCallback, useEffect, useState } from 'react'
import { View } from 'react-native'
import { type Href, useFocusEffect, useRouter } from 'expo-router'
import { directory } from '../application/directory'
import { profile } from '../application/profile'
import { logout, useOpenIM } from '../application/store'
import LoginScreen from '../auth/LoginScreen'
import type { Group } from '../domain/directory'
import { ProductHint } from '../groups/group-ui'
import { type MessageKey, useT } from '../i18n'
import { deleteAccount } from '../infrastructure/openim/account-settings-api'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductAvatar, ProductButton, ProductCard, ProductRow } from '../ui/primitives'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { EmailCodeCard } from './EmailCodeCard'

const consequences: [MessageKey, MessageKey][] = [
  ['deleteAccount.profileTitle', 'deleteAccount.profileText'],
  ['deleteAccount.contactsTitle', 'deleteAccount.contactsText'],
  ['deleteAccount.messagesTitle', 'deleteAccount.messagesText'],
  ['deleteAccount.graceTitle', 'deleteAccount.graceText'],
]

/**
 * 隐私与安全 → 注销账号, in three steps: what happens, the groups the user owns (handed over or
 * dismissed first, from each group's own page), and a code sent to the account's email. The
 * account goes after 7 days; signing in before then calls it off.
 */
export default function DeleteAccountScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <DeleteAccount key={session.userID} session={session} chatURL={config.chat} /> : <LoginScreen />
}

function DeleteAccount ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const t = useProductTheme()
  const router = useRouter()
  const task = useTask()
  const { run } = task
  const [step, setStep] = useState(0)
  const [owned, setOwned] = useState<Group[]>()
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [confirm, setConfirm] = useState(false)
  // The groups this user owns and has not dismissed, read again each time the page shows, as
  // they are handed over on each group's page.
  const loadOwned = useCallback(() => run(async current => {
    const mine: Group[] = []
    for (let offset = 0; ; ) {
      const page = await directory.groups(offset)
      mine.push(...page.filter(group => group.ownerUserID === session.userID && group.status !== 2))
      offset += page.length
      if (page.length < 30)
        break
    }
    if (current())
      setOwned(mine)
  }, { quiet: true }), [run, session.userID])
  useFocusEffect(useCallback(() => {
    if (step === 1)
      void loadOwned()
  }, [step, loadOwned]))
  useEffect(() => {
    if (step !== 2 || email)
      return
    void run(async current => {
      const self = await profile.self({ session, baseURL: chatURL })
      if (current())
        setEmail(self.email || '')
    }, { quiet: true })
  }, [step, email, run, session, chatURL])
  const steps = (
    <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: 16, paddingTop: 10 }}>
      {[0, 1, 2].map(index => (
        <View key={index} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: index <= step ? t.danger : t.surface2 }} />
      ))}
    </View>
  )
  return (
    <ProductPage title={tr('deleteAccount.title')} backHref='/chats/privacy' {...task}>
      {steps}
      {step === 0 && (
        <>
          <ProductSection>{tr('deleteAccount.whatHappens')}</ProductSection>
          <ProductInset>
            <ProductCard>
              {consequences.map(([title, text]) => (
                <ProductRow key={title} title={tr(title)} subtitle={tr(text)} chevron={false} />
              ))}
            </ProductCard>
          </ProductInset>
          <View style={{ padding: 16 }}>
            <ProductButton
              title={tr('deleteAccount.continue')}
              variant='danger'
              onPress={() => setStep(1)}
            />
          </View>
        </>
      )}
      {step === 1 && (
        <>
          <ProductSection>{owned?.length ? tr('deleteAccount.ownedGroups', { count: owned.length }) : tr('deleteAccount.groups')}</ProductSection>
          <ProductInset>
            <ProductCard>
              {owned === undefined
                ? <ProductRow title={tr('common.loading')} chevron={false} />
                : owned.length
                  ? owned.map(group => (
                    <ProductRow
                      key={group.groupID}
                      leading={<ProductAvatar group id={group.groupID} title={group.groupName} uri={group.faceURL} size={36} />}
                      title={group.groupName}
                      subtitle={tr('deleteAccount.handOver')}
                      onPress={() => router.push(`/chats/groups/${encodeURIComponent(group.groupID)}` as Href)}
                    />
                  ))
                  : <ProductRow title={tr('deleteAccount.noOwnedGroups')} chevron={false} />}
            </ProductCard>
          </ProductInset>
          {!!owned?.length && <ProductHint>{tr('deleteAccount.groupsHint')}</ProductHint>}
          <View style={{ padding: 16 }}>
            <ProductButton
              title={tr('deleteAccount.continue')}
              variant='danger'
              disabled={owned === undefined || owned.length > 0 || task.busy}
              onPress={() => setStep(2)}
            />
          </View>
        </>
      )}
      {step === 2 && (
        <>
          <ProductSection>{tr('deleteAccount.verify')}</ProductSection>
          <ProductInset>
            <EmailCodeCard chatURL={chatURL} email={email} usedFor={4} code={code} onCode={setCode} busy={task.busy} run={run} />
          </ProductInset>
          <View style={{ padding: 16 }}>
            <ProductButton
              title={tr('deleteAccount.submit')}
              variant='danger'
              disabled={!/^\d{6}$/.test(code) || task.busy}
              onPress={() => setConfirm(true)}
            />
          </View>
        </>
      )}
      {confirm && (
        <Confirm
          title={tr('deleteAccount.confirmTitle')}
          message={tr('deleteAccount.confirmMessage')}
          confirmLabel={tr('deleteAccount.confirm')}
          busy={task.busy}
          error={task.error}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            void run(async current => {
              await deleteAccount(session, chatURL, code)
              // The server signs every device out a moment later; this one goes now, and the
              // sign-in page says what happened and how to call it off.
              if (current())
                await logout('deleteAccount.submitted')
            })
          }}
        />
      )}
    </ProductPage>
  )
}
