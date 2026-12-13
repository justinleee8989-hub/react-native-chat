import React, { useEffect, useState } from 'react'
import { useLocalSearchParams, useRouter, type Href } from 'expo-router'
import { login, useOpenIM } from '../application/store'
import { defaultConfig, platformID } from '../config'
import type { MessageKey } from '../i18n'
import { useT } from '../i18n'
import { errorMessage } from '../shared/error-message'
import { showProductToast } from '../shared/ProductToast'
import { useResendCooldown } from '../shared/useResendCooldown'
import { useTask } from '../shared/useTask'
import { createAccountService, emailVerificationEnabled as emailEnabled, isValidEmail, type AccountMode } from './account-api'
import { AuthButton, AuthConsent, AuthField, AuthLink, AuthNotice, AuthPage } from './AuthForm'
import { normalizeEmail } from './email'

export default function AccountScreen ({ mode: requestedMode }: { mode?: AccountMode }) {
  const tr = useT()
  const params = useLocalSearchParams<{ mode?: string, email?: string }>()
  const router = useRouter()
  const mode = requestedMode || (params.mode === 'reset' ? 'reset' : 'register')
  const registering = mode === 'register'
  const { session, error: loginError, busy: loginBusy } = useOpenIM('session', 'error', 'busy')
  const task = useTask()
  const [email, setEmail] = useState(params.email || '')
  const [nickname, setNickname] = useState('')
  const [invitationCode, setInvitationCode] = useState('')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [notice, setNotice] = useState<MessageKey>()
  const [created, setCreated] = useState(false)
  // Registering needs the agreements accepted; a reset does not.
  const [agreed, setAgreed] = useState(false)
  // The address is judged once the user leaves the field (or arrives with one): judged as it was
  // typed, the first letter already read as a mistake.
  const [emailChecked, setEmailChecked] = useState(!!params.email)
  useEffect(() => {
    if (session)
      router.replace('/(tabs)/chats')
  }, [session, router])
  const { cooldown, start: startCooldown } = useResendCooldown()
  const validEmail = isValidEmail(email)
  const emailInvalid = emailChecked && !!email && !validEmail
  // The servers the app was built for: there is no choosing one on the login pages.
  const service = createAccountService(defaultConfig.chat, platformID, emailEnabled)
  const backToLogin = () =>
    router.replace({
      pathname: '/auth/login',
      params: { email: normalizeEmail(email) },
    } as Href)
  const submit = () => {
    if (
      task.busy ||
      loginBusy ||
      !emailEnabled ||
      !validEmail ||
      (registering && (!nickname.trim() || !agreed)) ||
      !code.trim() ||
      password.length < 6 ||
      password !== repeat
    )
      return
    void task.run(async current => {
      if (!created) {
        await service.submit({
          mode,
          email: email.trim(),
          code,
          password,
          nickname,
          invitationCode,
        })
        if (!current())
          return
        if (registering)
          setCreated(true)
      }
      if (registering) {
        await login(email, password)
      } else if (current()) {
        setPassword('')
        setRepeat('')
        setCode('')
        showProductToast(tr('auth.passwordResetDone'))
        backToLogin()
      }
    })
  }
  return (
    <AuthPage
      brand={false}
      onBack={backToLogin}
      title={registering ? tr('auth.createAccount') : tr('auth.resetTitle')}
      subtitle={registering ? tr('auth.registerSubtitle') : tr('auth.resetSubtitle')}
    >
      <>
        {!emailEnabled && (
          <AuthNotice>{tr('auth.emailDisabled')}</AuthNotice>
        )}
        <AuthField
          label={tr('auth.email')}
          placeholder={registering ? tr('auth.email') : tr('auth.registeredEmail')}
          keyboardType='email-address'
          autoComplete='email'
          showLabel
          value={email}
          onChangeText={setEmail}
          onBlur={() => setEmailChecked(true)}
          invalid={emailInvalid}
          editable={!task.busy && !loginBusy && !created}
        />
        {registering && (
          <AuthField
            label={tr('auth.nickname')}
            showLabel
            placeholder={tr('auth.nicknamePlaceholder')}
            value={nickname}
            onChangeText={setNickname}
            editable={!task.busy && !loginBusy && !created}
          />
        )}
        <AuthField
          label={tr('auth.emailCode')}
          showLabel
          placeholder={tr('auth.emailCode')}
          autoComplete='one-time-code'
          value={code}
          onChangeText={setCode}
          editable={!task.busy && !loginBusy && !created}
          trailing={
            <AuthLink
              accessibilityLabel={cooldown ? tr('auth.resendIn', { seconds: cooldown }) : tr('auth.sendEmailCode')}
              title={cooldown ? tr('auth.resendIn', { seconds: cooldown }) : tr('auth.sendCode')}
              disabled={
                created || loginBusy || task.busy || !emailEnabled || !validEmail || cooldown > 0
              }
              onPress={() => {
                void task.run(async current => {
                  await service.sendCode(email.trim(), mode, invitationCode.trim())
                  if (current()) {
                    setNotice('auth.codeSent')
                    startCooldown()
                  }
                })
              }}
            />
          }
        />
        <AuthField
          label={registering ? tr('auth.password') : tr('auth.newPassword')}
          placeholder={registering ? tr('auth.passwordHint') : tr('auth.newPasswordHint')}
          showLabel
          password
          reveal
          autoComplete='new-password'
          value={password}
          onChangeText={setPassword}
          editable={!task.busy && !loginBusy && !created}
        />
        <AuthField
          label={tr('auth.confirmPassword')}
          placeholder={registering ? tr('auth.confirmPassword') : tr('auth.confirmNewPassword')}
          returnKeyType={registering ? 'next' : 'go'}
          onSubmitEditing={registering ? undefined : submit}
          showLabel
          password
          reveal
          autoComplete='new-password'
          value={repeat}
          onChangeText={setRepeat}
          editable={!task.busy && !loginBusy && !created}
        />
        {registering && (
          <AuthField
            returnKeyType='go'
            onSubmitEditing={submit}
            label={tr('auth.invitationCode')}
            showLabel
            placeholder={tr('auth.invitationCode')}
            value={invitationCode}
            onChangeText={setInvitationCode}
            editable={!task.busy && !loginBusy && !created}
          />
        )}
        {registering && (
          <AuthConsent
            checked={agreed}
            onChange={setAgreed}
            onOpen={doc => router.push(`/legal/${doc}` as Href)}
            disabled={task.busy || loginBusy || created}
          />
        )}
        <AuthButton
          title={
            task.busy || loginBusy
              ? tr('auth.working')
              : created
                ? tr('auth.retryLogin')
                : registering
                  ? tr('auth.createAccount')
                  : tr('auth.resetPassword')
          }
          busy={task.busy || loginBusy}
          disabled={
            !emailEnabled ||
            !validEmail ||
            (registering && (!nickname.trim() || !agreed)) ||
            !code.trim() ||
            password.length < 6 ||
            password !== repeat
          }
          onPress={submit}
        />
        {/* What the form has to say goes under its button, where the page has room: between the
            fields, each line that came and went moved everything under it. */}
        {emailInvalid && <AuthNotice error>{tr('auth.invalidEmail')}</AuthNotice>}
        {!!repeat && password !== repeat && <AuthNotice error>{tr('auth.passwordMismatch')}</AuthNotice>}
        {!!(task.error || (created && loginError)) && (
          <AuthNotice error>{task.error || errorMessage(loginError, tr)}</AuthNotice>
        )}
        {!!notice && <AuthNotice>{tr(notice)}</AuthNotice>}
        {created && !session && <AuthNotice>{tr('auth.createdRetryLogin')}</AuthNotice>}
        <AuthLink
          title={registering ? tr('auth.haveAccount') : tr('auth.backToLogin')}
          disabled={task.busy || loginBusy}
          onPress={backToLogin}
        />
      </>
    </AuthPage>
  )
}
