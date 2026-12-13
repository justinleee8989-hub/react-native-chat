import React, { useCallback, useEffect, useState } from 'react'
import { type Href, useLocalSearchParams } from 'expo-router'
import { fetchAccountProfile, keptAccountProfile, updateAccountProfile, useKeptAccountProfile } from '../application/account-profile'
import { useOpenIM } from '../application/store'
import { audiences, type AccountProfile, type AccountProfilePatch, type Audience } from '../domain/account-profile'
import { ProductHint } from '../groups/group-ui'
import { type MessageKey, useT } from '../i18n'
import { useTask } from '../shared/useTask'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { audienceLabel } from './profile-format'

export type PrivacySetting = 'lastSeen' | 'birth' | 'addFriend' | 'call' | 'groupInvite'

interface Option {
  title: MessageKey
  section: MessageKey
  hint: MessageKey
  choices: Audience[]
  value: (account: AccountProfile) => Audience
  patch: (choice: Audience) => AccountProfilePatch
}

/** Each setting with the audiences it offers; "add me as a friend" is OpenIM's yes or no. */
export const privacyOptions: Record<PrivacySetting, Option> = {
  lastSeen: {
    title: 'privacy.lastSeen',
    section: 'privacy.lastSeenSection',
    hint: 'privacy.lastSeenHint',
    choices: [audiences.everyone, audiences.friends, audiences.nobody],
    value: account => account.allowLastSeen,
    patch: choice => ({ allowLastSeen: choice }),
  },
  birth: {
    title: 'privacy.birthVisibility',
    section: 'privacy.birthSection',
    hint: 'privacy.birthHint',
    choices: [audiences.everyone, audiences.friends, audiences.nobody],
    value: account => account.birthVisibility,
    patch: choice => ({ birthVisibility: choice }),
  },
  addFriend: {
    title: 'privacy.addFriend',
    section: 'privacy.addFriendSection',
    hint: 'privacy.addFriendHint',
    choices: [audiences.everyone, audiences.nobody],
    value: account => account.allowAddFriend ? audiences.everyone : audiences.nobody,
    patch: choice => ({ allowAddFriend: choice === audiences.everyone }),
  },
  call: {
    title: 'privacy.call',
    section: 'privacy.callSection',
    hint: 'privacy.callHint',
    choices: [audiences.friends, audiences.nobody],
    // An old "everyone" reads as itself until changed.
    value: account => account.allowCall,
    patch: choice => ({ allowCall: choice }),
  },
  groupInvite: {
    title: 'privacy.groupInvite',
    section: 'privacy.groupInviteSection',
    hint: 'privacy.groupInviteHint',
    choices: [audiences.everyone, audiences.friends, audiences.nobody],
    value: account => account.allowGroupInvite,
    patch: choice => ({ allowGroupInvite: choice }),
  },
}

export function isPrivacySetting (value: unknown): value is PrivacySetting {
  return typeof value === 'string' && value in privacyOptions
}

/** 隐私与安全 → one privacy setting: pick who it lets in; the choice is saved at once. */
export default function PrivacyOptionScreen () {
  const { session, config } = useOpenIM('session', 'config')
  const { setting } = useLocalSearchParams<{ setting?: string }>()
  if (!session || !isPrivacySetting(setting))
    return null
  return <PrivacyOption key={`${session.userID}:${session.imToken}:${setting}`} session={session} chatURL={config.chat} setting={setting} />
}

function PrivacyOption ({ session, chatURL, setting }: {
  session: NonNullable<ReturnType<typeof useOpenIM>['session']>
  chatURL: string
  setting: PrivacySetting
}) {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const { run } = task
  const option = privacyOptions[setting]
  // The choice last read opens with the page: the ✓ came up to 0.8s after it (2026-12-12).
  const [account, setAccount] = useState<AccountProfile | undefined>(() => keptAccountProfile(session))
  useKeptAccountProfile(session, kept => setAccount(shown => shown ?? kept))
  const refresh = useCallback((quiet = false) => run(async current => {
    const found = await fetchAccountProfile(session, chatURL)
    if (current())
      setAccount(found)
  }, { quiet }), [run, session, chatURL])
  useEffect(() => {
    void refresh(true)
  }, [refresh])
  const selected = account ? option.value(account) : undefined
  const choose = (choice: Audience) => {
    if (!account || choice === selected)
      return
    const before = account
    const patch = option.patch(choice)
    setAccount({ ...account, ...patch })
    void run(async current => {
      try {
        await updateAccountProfile(session, chatURL, patch)
      } catch (error) {
        if (current())
          setAccount(before)
        throw error
      }
    })
  }
  return (
    <ProductPage title={tr(option.title)} backHref={'/chats/privacy' as Href} {...task} loading={!account && !task.error} onRetry={() => {
      void refresh()
    }}
    >
      <ProductSection>{tr(option.section)}</ProductSection>
      <ProductInset>
        <ProductCard>
          {option.choices.map(choice => (
            <ProductRow
              key={choice}
              title={tr(audienceLabel(choice))}
              chevron={false}
              trailing={choice === selected ? <ProductIcon name='check' size={20} color={t.accent} /> : undefined}
              onPress={account && !task.busy ? () => choose(choice) : undefined}
            />
          ))}
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr(option.hint)}</ProductHint>
    </ProductPage>
  )
}
