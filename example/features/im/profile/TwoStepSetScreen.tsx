import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import { useRouter } from 'expo-router'
import md5 from 'md5'
import { deviceID } from '../application/device-id'
import { profile } from '../application/profile'
import { useOpenIM } from '../application/store'
import { ProductHint, SettingField } from '../groups/group-ui'
import { useT } from '../i18n'
import { setTwoStep } from '../infrastructure/openim/account-settings-api'
import { showProductToast } from '../shared/ProductToast'
import { useTask } from '../shared/useTask'
import { ProductButton, ProductCard } from '../ui/primitives'
import { ProductInset, ProductPage, ProductSection } from '../ui/ProductPage'
import { EmailCodeCard } from './EmailCodeCard'

export const twoStepMinLength = 6
export const twoStepHintMaxLength = 32

/**
 * 两步验证 → 设置额外密码 (or changing it): the password twice, an optional hint shown when signing
 * in, and a code sent to the account's email. This device is trusted from then on.
 */
export default function TwoStepSetScreen () {
  const { session, config } = useOpenIM('session', 'config')
  return session ? <TwoStepSet key={session.userID} session={session} chatURL={config.chat} /> : null
}

function TwoStepSet ({ session, chatURL }: { session: NonNullable<ReturnType<typeof useOpenIM>['session']>, chatURL: string }) {
  const tr = useT()
  const router = useRouter()
  const task = useTask()
  const { run } = task
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [hint, setHint] = useState('')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  useEffect(() => {
    void run(async current => {
      const self = await profile.self({ session, baseURL: chatURL })
      if (current())
        setEmail(self.email || '')
    }, { quiet: true })
  }, [run, session, chatURL])
  const problem = password && password.length < twoStepMinLength
    ? tr('twoStep.tooShort', { count: twoStepMinLength })
    : repeat && password !== repeat ? tr('auth.passwordMismatch') : ''
  const ready = password.length >= twoStepMinLength && password === repeat && /^\d{6}$/.test(code)
  const save = () => {
    void run(async current => {
      await setTwoStep(session, chatURL, { password: md5(password), hint: hint.trim(), verifyCode: code, deviceID: await deviceID() })
      if (!current())
        return
      showProductToast(tr('twoStep.saved'))
      if (router.canGoBack())
        router.back()
      else
        router.replace('/chats/two-step')
    })
  }
  return (
    <ProductPage title={tr('twoStep.setTitle')} backHref='/chats/two-step' busy={task.busy} error=''>
      <ProductSection>{tr('twoStep.password')}</ProductSection>
      <ProductInset>
        <ProductCard>
          <SettingField
            accessibilityLabel={tr('twoStep.password')}
            placeholder={tr('twoStep.newPlaceholder')}
            secureTextEntry
            autoCapitalize='none'
            editable={!task.busy}
            value={password}
            onChangeText={setPassword}
          />
          <SettingField
            accessibilityLabel={tr('twoStep.repeat')}
            placeholder={tr('twoStep.repeat')}
            secureTextEntry
            autoCapitalize='none'
            editable={!task.busy}
            value={repeat}
            onChangeText={setRepeat}
          />
          <SettingField
            accessibilityLabel={tr('twoStep.hint')}
            placeholder={tr('twoStep.hintPlaceholder')}
            autoCapitalize='none'
            maxLength={twoStepHintMaxLength}
            editable={!task.busy}
            value={hint}
            onChangeText={setHint}
          />
        </ProductCard>
      </ProductInset>
      {problem ? <ProductHint error>{problem}</ProductHint> : <ProductHint>{tr('twoStep.hintHint')}</ProductHint>}
      <ProductSection>{tr('deleteAccount.verify')}</ProductSection>
      <ProductInset>
        <EmailCodeCard chatURL={chatURL} email={email} usedFor={5} code={code} onCode={setCode} busy={task.busy} run={run} />
      </ProductInset>
      {!!task.error && <ProductHint error>{task.error}</ProductHint>}
      <View style={{ padding: 16 }}>
        <ProductButton title={tr('twoStep.save')} disabled={!ready || task.busy} onPress={save} />
      </View>
    </ProductPage>
  )
}
