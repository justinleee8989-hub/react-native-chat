import React, { useEffect, useRef, useState } from 'react'
import type { TextInput } from 'react-native'
import { useLocalSearchParams, useNavigation, useRouter, type Href } from 'expo-router'
import { dismissError, login, switchAccount, useOpenIM } from '../application/store'
import { platformID } from '../config'
import { useT } from '../i18n'
import { sendAccountCode } from '../infrastructure/openim/account-settings-api'
import { type NavigationWithTransitions, onOpeningTransition } from '../navigation/opening-transition'
import { errorKey, errorMessage } from '../shared/error-message'
import { ServerError } from '../shared/product-error'
import { useInFront } from '../shared/useInFront'
import {
  AuthButton,
  AuthField,
  AuthLink,
  AuthNotice,
  AuthPage,
  AuthPrompt,
} from './AuthForm'
import { DeviceApprovalStep } from './DeviceApprovalStep'
import { normalizeAccount } from './email'

/**
 * `adding`: 多账号's 添加账号, opened while signed in. The page starts empty and goes back to the
 * app once the new account is in use.
 */
export default function LoginScreen ({ adding = false }: { adding?: boolean }) {
  const tr = useT()
  const router = useRouter()
  const params = useLocalSearchParams<{ email?: string }>()
  const state = useOpenIM('accounts', 'busy', 'config', 'deviceApproval', 'error', 'lastAccount', 'session')
  // The account last signed in here, unless the page was opened with one (from 注册 or 忘记密码):
  // a sign-out for an expired login then only asks for the password.
  const last = params.email || adding ? undefined : state.lastAccount
  const [account, setAccount] = useState(params.email || last?.account || '')
  const [password, setPassword] = useState('')
  // The last account is read from storage alongside startup and can arrive after this page mounts;
  // it fills the form then, unless the user has started typing.
  const touched = useRef(!!(params.email || last))
  const lastAccount = adding ? undefined : state.lastAccount
  useEffect(() => {
    if (touched.current || params.email || !lastAccount)
      return
    touched.current = true
    setAccount(lastAccount.account)
  }, [lastAccount, params.email])
  // Added: the account the page opened with is no longer the one in use.
  const [openedAs] = useState(state.session?.userID)
  const addedAs = adding && state.session && state.session.userID !== openedAs ? state.session.userID : ''
  useEffect(() => {
    if (addedAs)
      router.dismissTo('/(tabs)/chats')
  }, [addedAs, router])
  // A failed sign-in slumps the sprite until the user types again. Only the field the server said
  // is wrong is edged in red: an unknown account the email, a wrong password both (the server does
  // not say which). A connection problem or a timeout is not the user's typing, so neither is red.
  const [refused, setRefused] = useState(false)
  const failed = refused && !!state.error && !state.busy
  const failure = failed ? errorKey(state.error) : undefined
  const wrongAccount = failure === 'serverError.20001' || failure === 'serverError.20002'
  const wrongPassword = failure === 'serverError.20001'
  // Typing again also puts away the refusal's notice. A notice the page opened with (why the user
  // was signed out) stays: it was never a refusal. The next refusal is a new error, and shows.
  // 添加账号 opens over the app, so what failed before it opened is not its own, and what failed on
  // it is put away when it closes.
  const [dismissed, setDismissed] = useState<unknown>(adding ? state.error : undefined)
  useEffect(() => adding ? dismissError : undefined, [adding])
  // 两步验证: the server asked for the extra password (20211, its hint in errDlt). The page stays
  // on that step once the user answers, through a wrong one, until they go back.
  const asked = failed && state.error instanceof ServerError && state.error.errCode === 20211 ? state.error : undefined
  const [twoStep, setTwoStep] = useState<{ hint: string, reset: boolean }>()
  const step = asked ? { hint: asked.errDlt, reset: twoStep?.reset ?? false } : twoStep
  const [extra, setExtra] = useState('')
  const [code, setCode] = useState('')
  const [wait, setWait] = useState(0)
  useEffect(() => {
    if (!wait)
      return
    const timer = setTimeout(() => setWait(value => Math.max(0, value - 1)), 1000)
    return () => clearTimeout(timer)
  }, [wait])
  const [sendError, setSendError] = useState<unknown>()
  const notice = sendError || (state.error && state.error !== dismissed && !asked ? state.error : undefined)
  const edit = () => {
    if (refused)
      setDismissed(state.error)
    setRefused(false)
    setSendError(undefined)
  }
  const type = (value: string) => {
    touched.current = true
    edit()
    setAccount(value)
  }
  const typePassword = (value: string) => {
    edit()
    setPassword(value)
  }
  // What the sprite in the brand mark acts out: the field in use, and the password while it is shown
  // (on the web, pressing 显示 takes the focus off the field).
  const [focused, setFocused] = useState<'email' | 'password'>()
  const [shown, setShown] = useState(false)
  const mood = state.busy
    ? 'busy'
    : failed
      ? 'error'
      : focused === 'email'
        ? 'email'
        : shown && !!password
          ? 'peek'
          : focused === 'password'
            ? 'password'
            : 'idle'
  const blur = () => setFocused(undefined)
  // Opened at start-up, `autoFocus` brings up the keyboard. After a sign-out the page arrives with
  // a stack transition, and Android gives a field focused during it the cursor but no keyboard;
  // focusing again when the opening transition ends shows it. Its closing transition (signed in)
  // is ignored, or the keyboard would come up over the home page.
  const passwordField = useRef<React.ComponentRef<typeof TextInput>>(null)
  const filled = !!account
  const navigation = useNavigation() as unknown as NavigationWithTransitions
  useEffect(() => {
    if (!filled)
      return
    return onOpeningTransition(navigation, 'transitionEnd', () => passwordField.current?.focus())
  }, [filled, navigation])
  // 注册 and 忘记密码 open over this page: the sprite holds still under them, not looping unseen.
  const covered = !useInFront()
  // 忘记密码 is for the account in the form. 注册 is for another one: the account last signed in
  // here is already registered, so only an address the user typed is carried over.
  const navigate = (mode: 'register' | 'reset') => {
    const email = account.trim()
    const carried = mode === 'reset' || email !== lastAccount?.account ? email : ''
    router.push({ pathname: `/auth/${mode}`, params: { email: carried } } as Href)
  }
  const submit = () => {
    if (!account.trim() || !password || state.busy)
      return
    setRefused(true)
    void login(account, password)
  }
  if (state.deviceApproval)
    return <DeviceApprovalStep session={state.deviceApproval.session} covered={covered} />
  if (step) {
    // Typing clears the refusal that brought the page here; the step is kept in state first.
    const stay = () => {
      setTwoStep(current => current ?? step)
      edit()
    }
    const leave = () => {
      edit()
      setTwoStep(undefined)
      setExtra('')
      setCode('')
    }
    const submitStep = () => {
      if (state.busy || (step.reset ? !/^\d{6}$/.test(code) : !extra))
        return
      setTwoStep(step)
      setRefused(true)
      void login(account, password, step.reset ? { resetCode: code } : { password: extra })
    }
    return (
      <AuthPage
        title={tr('twoStep.loginTitle')}
        subtitle={step.reset ? tr('twoStep.resetSubtitle', { email: account.trim() }) : tr('twoStep.loginSubtitle')}
        mood={state.busy ? 'busy' : failed ? 'error' : 'password'}
        typed={0}
        covered={covered}
        end={<AuthLink title={tr('common.back')} disabled={state.busy} onPress={leave} />}
      >
        {step.reset ? (
          <>
            <AuthField
              label={tr('deleteAccount.code')}
              showLabel
              placeholder={tr('deleteAccount.codePlaceholder')}
              keyboardType='number-pad'
              maxLength={6}
              autoFocus
              value={code}
              onChangeText={value => {
                stay()
                setCode(value.replace(/\D/g, '').slice(0, 6))
              }}
              editable={!state.busy}
              returnKeyType='go'
              onSubmitEditing={submitStep}
            />
            <AuthLink
              title={wait ? tr('deleteAccount.resendIn', { seconds: wait }) : tr('deleteAccount.sendCode')}
              trailing
              disabled={state.busy || wait > 0}
              onPress={() => {
                stay()
                setWait(60)
                sendAccountCode(state.config.chat, normalizeAccount(account), 5, platformID).catch(error => {
                  setWait(0)
                  setSendError(error)
                })
              }}
            />
          </>
        ) : (
          <>
            {!!step.hint && <AuthNotice>{tr('twoStep.hintIs', { hint: step.hint })}</AuthNotice>}
            <AuthField
              label={tr('twoStep.password')}
              showLabel
              placeholder={tr('twoStep.passwordPlaceholder')}
              password
              reveal
              autoFocus
              value={extra}
              onChangeText={value => {
                stay()
                setExtra(value)
              }}
              editable={!state.busy}
              returnKeyType='go'
              onSubmitEditing={submitStep}
            />
            <AuthLink
              title={tr('twoStep.forgot')}
              trailing
              disabled={state.busy}
              onPress={() => {
                edit()
                setTwoStep({ hint: step.hint, reset: true })
              }}
            />
          </>
        )}
        {!!notice && <AuthNotice error>{errorMessage(notice, tr)}</AuthNotice>}
        <AuthButton
          title={state.busy ? tr('auth.connecting') : step.reset ? tr('twoStep.resetSignIn') : tr('auth.signIn')}
          busy={state.busy}
          disabled={step.reset ? !/^\d{6}$/.test(code) : !extra}
          onPress={submitStep}
        />
      </AuthPage>
    )
  }
  return (
    <AuthPage
      title={adding ? tr('accounts.addTitle') : tr('auth.welcomeBack')}
      subtitle={adding ? tr('accounts.addSubtitle') : tr('auth.loginSubtitle')}
      onBack={adding && !state.busy ? () => {
        if (router.canGoBack())
          router.back()
        else
          router.replace('/(tabs)/me')
      } : undefined}
      mood={mood}
      typed={account.length}
      covered={covered}
      // Adding an account: 注册 and 忘记密码 are pages for the signed-out app, so only signing in.
      end={adding ? undefined : (
        <AuthPrompt text={tr('auth.noAccount')}>
          <AuthLink title={tr('auth.register')} disabled={state.busy} onPress={() => navigate('register')} />
        </AuthPrompt>
      )}
    >
      <AuthField
        label={tr('auth.emailAccount')}
        showLabel
        placeholder={tr('auth.emailPlaceholder')}
        keyboardType='email-address'
        autoComplete='email'
        value={account}
        onChangeText={type}
        onFocus={() => setFocused('email')}
        onBlur={blur}
        invalid={wrongAccount}
        editable={!state.busy}
      />
      <AuthField
        label={tr('auth.password')}
        showLabel
        placeholder={tr('auth.passwordPlaceholder')}
        password
        reveal
        onRevealChange={setShown}
        autoComplete='current-password'
        ref={passwordField}
        autoFocus={filled}
        value={password}
        onChangeText={typePassword}
        onFocus={() => setFocused('password')}
        onBlur={blur}
        invalid={wrongPassword}
        editable={!state.busy}
        returnKeyType='go'
        onSubmitEditing={submit}
      />
      {!adding && <AuthLink title={tr('auth.forgotPassword')} trailing disabled={state.busy} onPress={() => navigate('reset')} />}
      <AuthButton
        title={state.busy ? tr('auth.connecting') : tr('auth.signIn')}
        busy={state.busy}
        disabled={!account.trim() || !password}
        onPress={submit}
      />
      {/* Under the button, where the page has room: above it, it pushed the button down as it came
          and back up as the user typed again. */}
      {!!notice && <AuthNotice error>{errorMessage(notice, tr)}</AuthNotice>}
      {/* Signed out of one account (expired or kicked) while others stay signed in here: they
          are a tap away, not behind this account's password. */}
      {!adding && !!state.accounts?.length && (
        <AuthPrompt text={tr('accounts.stillSignedIn')}>
          {state.accounts.map(item => (
            <AuthLink
              key={item.session.userID}
              title={item.name || item.account || item.session.userID}
              disabled={state.busy}
              onPress={() => void switchAccount(item.session.userID)}
            />
          ))}
        </AuthPrompt>
      )}
    </AuthPage>
  )
}
