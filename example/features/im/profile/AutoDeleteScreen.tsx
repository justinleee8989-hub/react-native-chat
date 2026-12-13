import React, { useCallback, useEffect, useState } from 'react'
import { fetchAccountProfile, keptAccountProfile, updateAccountProfile, useKeptAccountProfile } from '../application/account-profile'
import { useOpenIM } from '../application/store'
import { type AccountProfile, type AutoDelete, autoDeleteTimes } from '../domain/account-profile'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductCard, ProductRow } from '../ui/primitives'
import { ProductIcon } from '../ui/ProductIcon'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { useProductTheme } from '../ui/theme'
import { autoDeleteLabel } from './profile-format'
import { SettingIntro } from './SettingIntro'

/**
 * 隐私与安全 → 自动删除消息: the time new chats and groups start with; messages are deleted that
 * long after they are sent. Conversations that already exist keep theirs.
 */
export default function AutoDeleteScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <AutoDeleteSetting key={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} /> : null
}

function AutoDeleteSetting ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const t = useProductTheme()
  const task = useTask()
  const { run } = task
  const [account, setAccount] = useState<AccountProfile | undefined>(() => keptAccountProfile(session))
  useKeptAccountProfile(session, kept => setAccount(shown => shown ?? kept))
  const [asking, setAsking] = useState<AutoDelete>()
  const refresh = useCallback((quiet = false) => run(async current => {
    const found = await fetchAccountProfile(session, chatURL)
    if (current())
      setAccount(found)
  }, { quiet }), [run, session, chatURL])
  useEffect(() => {
    void refresh(true)
  }, [refresh])
  const save = (choice: AutoDelete) => {
    if (!account)
      return
    const before = account
    setAccount({ ...account, autoDelete: choice })
    setAsking(undefined)
    void run(async current => {
      try {
        await updateAccountProfile(session, chatURL, { autoDelete: choice })
      } catch (error) {
        if (current())
          setAccount(before)
        throw error
      }
    })
  }
  const choose = (choice: AutoDelete) => {
    if (!account || choice === account.autoDelete)
      return
    // Turning it on is asked first; turning it off is not.
    if (choice)
      setAsking(choice)
    else
      save(0)
  }
  return (
    <ProductPage title={tr('autoDelete.title')} backHref='/chats/privacy' {...task} loading={!account && !task.error} onRetry={() => {
      void refresh()
    }}
    >
      <SettingIntro icon='trash' text={tr('autoDelete.intro')} />
      <ProductSection>{tr('autoDelete.default')}</ProductSection>
      <ProductInset>
        <ProductCard>
          {autoDeleteTimes.map(time => (
            <ProductRow
              key={time}
              title={tr(autoDeleteLabel(time))}
              chevron={false}
              trailing={time === account?.autoDelete ? <ProductIcon name='check' size={20} color={t.accent} /> : undefined}
              onPress={account && !task.busy ? () => choose(time) : undefined}
            />
          ))}
        </ProductCard>
      </ProductInset>
      <ProductHint>{tr('autoDelete.hint')}</ProductHint>
      {asking !== undefined && (
        <Confirm
          title={tr('autoDelete.confirmTitle')}
          message={tr('autoDelete.confirmMessage', { time: tr(autoDeleteLabel(asking)) })}
          confirmLabel={tr('autoDelete.confirm')}
          danger={false}
          busy={false}
          onCancel={() => setAsking(undefined)}
          onConfirm={() => save(asking)}
        />
      )}
    </ProductPage>
  )
}
