import React, { useEffect, useState } from 'react'
import { Href, useRootNavigationState, useRouter, useSegments } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { subscribeForeground } from '../application/foreground'
import { resumeConnection, useOpenIM } from '../application/store'
import { launchScreenMinLeft } from './launch-screen'
import { startupDiagnostics } from './startup-diagnostics'
import { sessionKey, useStartupReadiness } from './StartupReadiness'
import { StartupScreen } from './StartupScreen'
import { useStartupCoverDiagnostics } from './useStartupDiagnostics'

/** Keep the root navigator mounted while saved credentials are restored. */
export default function SessionGuard () {
  const { initialized, session, busy } = useOpenIM('initialized', 'session', 'busy')
  const segments = useSegments()
  // Back in the front, a connection that was lost is tried again at once.
  useEffect(() => subscribeForeground(resumeConnection), [])
  const router = useRouter()
  const navigation = useRootNavigationState()
  const auth = segments[0] === 'auth'
  // The agreements open from the registration page and from 关于: signed in or not, they stay.
  const development = segments[0] === 'chat' || segments[0] === 'explore' || segments[0] === 'legal'
  useEffect(() => {
    if (!navigation?.key || !initialized || (!session && busy) || development)
      return
    if (!session && !auth)
      router.replace('/auth/login' as Href)
    else if (session && auth)
      router.replace('/(tabs)/chats')
  }, [auth, busy, development, initialized, navigation?.key, router, session])
  const { readyKey, markReady } = useStartupReadiness()
  const account = sessionKey(session)
  const home = segments[0] === '(tabs)' && (!segments[1] || segments[1] === 'chats')
  const routeReady = development || (initialized && (auth ? !session : !!session))
  const homePending = !!session && home && readyKey !== account
  const [presented, setPresented] = useState('')
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!homePending)
      return
    const timer = setTimeout(() => setSlow(true), 15000)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [homePending, session])
  useEffect(() => {
    if (!routeReady || homePending || !session)
      return
    // Content-size/empty-state layout has committed. Keep the product cover through
    // the next paint rather than exposing the FlatList's initial mount.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setPresented(account))
    })
    return () => cancelAnimationFrame(frame)
  }, [account, homePending, routeReady, session])
  const ready = routeReady && (!session || !home || presented === account)
  useStartupCoverDiagnostics(account, ready && home && !!session)
  useEffect(() => {
    if (!ready)
      return
    // A fast restore can skip the RN startup view entirely. Let the resolved route
    // commit its first frame before removing the native surface above it, and the launch screen
    // stay its minimum (`launch-screen.ts`).
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        timer = setTimeout(() => {
          SplashScreen.hide()
          startupDiagnostics.splashRequested()
        }, launchScreenMinLeft())
      })
    })
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(timer)
    }
  }, [ready])
  if (ready)
    return null
  // A sign-out keeps this cover up until the account's teardown ends (`busy`), then the login page.
  const leaving = initialized && !session && busy && !auth
  return <StartupScreen leaving={leaving} onContinue={slow && session && routeReady ? () => markReady(session) : undefined} />
}
