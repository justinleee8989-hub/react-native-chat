import React, { useCallback, useState } from 'react'
import { View } from 'react-native'
import { type Href, useFocusEffect, useRouter } from 'expo-router'
import md5 from 'md5'
import { fetchAccountProfile, keptAccountProfile, useKeptAccountProfile } from '../application/account-profile'
import { useOpenIM } from '../application/store'
import { ProductHint } from '../groups/group-ui'
import { useT } from '../i18n'
import { disableTwoStep } from '../infrastructure/openim/account-settings-api'
import { ProductPromptField } from '../shared/ProductPromptField'
import { Confirm } from '../shared/shared'
import { useTask } from '../shared/useTask'
import { ProductButton, ProductCard, ProductRow } from '../ui/primitives'
import { ProductInset, ProductPage } from '../ui/ProductPage'
import { SettingIntro } from './SettingIntro'

/**
 * 隐私与安全 → 两步验证: while it is off, what it does and a button that sets the extra password;
 * while it is on, changing that password or turning it off, which asks for the password again.
 */
export default function TwoStepScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <TwoStep key={`${session.userID}:${session.imToken}`} session={session} chatURL={config.chat} /> : null
}

function TwoStep ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const router = useRouter()
  const task = useTask()
  const { run } = task
  // Turning it off has its own task, so a wrong password stays in the dialog, not on the page.
  const off = useTask()
  const [on, setOn] = useState<boolean | undefined>(() => keptAccountProfile(session)?.twoStep)
  useKeptAccountProfile(session, kept => setOn(shown => shown ?? kept.twoStep))
  const [closing, setClosing] = useState(false)
  const [password, setPassword] = useState('')
  // Whether the field still holds the password that was last sent; a failure shows only until it is edited.
  const [sent, setSent] = useState(false)
  const refresh = useCallback((quiet = false) => run(async current => {
    const found = await fetchAccountProfile(session, chatURL)
    if (current())
      setOn(found.twoStep)
  }, { quiet }), [run, session, chatURL])
  // Again after the set page saves.
  useFocusEffect(useCallback(() => {
    void refresh(true)
  }, [refresh]))
  const set = () => router.push('/chats/two-step-set' as Href)
  return (
    <ProductPage title={tr('twoStep.title')} backHref='/chats/privacy' {...task} error={task.error} loading={on === undefined && !task.error} onRetry={() => {
      void refresh()
    }}
    >
      {on === false && (
        <SettingIntro icon='shield' title={tr('twoStep.title')} text={tr('twoStep.intro')}>
          <View style={{ alignSelf: 'stretch', marginTop: 28 }}>
            <ProductButton title={tr('twoStep.set')} onPress={set} />
          </View>
        </SettingIntro>
      )}
      {on && (
        <>
          <SettingIntro icon='shield' title={tr('twoStep.onTitle')} text={tr('twoStep.onIntro')} />
          <View style={{ height: 20 }} />
          <ProductInset>
            <ProductCard>
              <ProductRow title={tr('twoStep.change')} onPress={set} />
              <ProductRow title={tr('twoStep.turnOff')} danger chevron={false} onPress={() => {
                setPassword('')
                setSent(false)
                setClosing(true)
              }}
              />
            </ProductCard>
          </ProductInset>
          <ProductHint>{tr('twoStep.forgotHint')}</ProductHint>
        </>
      )}
      {closing && (
        <Confirm
          title={tr('twoStep.turnOffTitle')}
          message={tr('twoStep.turnOffMessage')}
          confirmLabel={tr('twoStep.turnOffConfirm')}
          busy={off.busy}
          error={sent ? off.error : ''}
          onCancel={() => setClosing(false)}
          onConfirm={() => {
            if (!password)
              return
            setSent(true)
            void off.run(async current => {
              await disableTwoStep(session, chatURL, md5(password))
              if (current()) {
                setClosing(false)
                setOn(false)
              }
            })
          }}
        >
          <ProductPromptField
            placeholder={tr('twoStep.password')}
            secureTextEntry
            autoCapitalize='none'
            value={password}
            onChangeText={value => {
              setPassword(value)
              setSent(false)
            }}
          />
        </Confirm>
      )}
    </ProductPage>
  )
}
