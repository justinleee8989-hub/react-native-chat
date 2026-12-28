import React, { useEffect, useState } from 'react'
import { Href, useRootNavigationState, useRouter, useSegments } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { subscribeForeground } from '../application/foreground'
import { usePushNotifications } from '../application/push-notifications'
import { resumeConnection, retryRestore, useOpenIM } from '../application/store'
import { useSystemCalls } from '../calls/system-calls'
import { relaunchDesktop } from '../infrastructure/e2ee/web/desktop-vault-client'
import { isDesktopApp } from '../shared/desktop-app'
import { LAUNCH_SCREEN_MIN_MS, launchScreenMinLeft } from './launch-screen'
import { startupDiagnostics } from './startup-diagnostics'
import { sessionKey, useStartupReadiness } from './StartupReadiness'
import { StartupScreen } from './StartupScreen'
import { useStartupCoverDiagnostics } from './useStartupDiagnostics'

function retryKeyring () {
  if (!relaunchDesktop())
    void retryRestore()
}

/** Keep the root navigator mounted while saved credentials are restored. */
export default function SessionGuard () {
  const { initialized, session, busy, keyringFailed } = useOpenIM('initialized', 'session', 'busy', 'keyringFailed')
  // Typed routes describe the segments as one string; nested routes ((tabs)/chats) have more.
  const segments: readonly string[] = useSegments()
  // Back in the front, a connection that was lost is tried again at once.
  useEffect(() => subscribeForeground(resumeConnection), [])
  usePushNotifications()
  useSystemCalls()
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
  // The desktop app has no launch screen of its own: this page (the mark) is its first screen, and
  // stays the launch screen's minimum from when it shows (`launch-screen.ts`). Taken away as soon as
  // the chats were ready, it showed for 0.4s between the empty window and the chats; counted from
  // the start of the code, as on the phones, or from this guard's first render, it still showed for
  // well under the second: the page is drawn 0.3-0.6s after those on a Mac. So from its layout.
  // The phones keep theirs under the launch screen as before.
  const [shownAt, setShownAt] = useState<number>()
  const [shownLongEnough, setShownLongEnough] = useState(!isDesktopApp)
  useEffect(() => {
    if (shownLongEnough || shownAt === undefined)
      return
    const timer = setTimeout(() => setShownLongEnough(true), Math.max(0, shownAt + LAUNCH_SCREEN_MIN_MS - Date.now()))
    return () => clearTimeout(timer)
  }, [shownAt, shownLongEnough])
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
  // The saved login could not be opened because the system keyring did not give the key: this page
  // stays, says so and offers to try again, instead of the login page (signing in needs the key too).
  // In the desktop app trying again restarts it (`relaunchDesktop`).
  if (keyringFailed && !session)
    return <StartupScreen failure={busy ? undefined : 'startup.keyringFailed'} onRetry={retryKeyring} />
  if (ready && shownLongEnough)
    return null
  // A sign-out keeps this cover up until the account's teardown ends (`busy`), then the login page.
  const leaving = initialized && !session && busy && !auth
  return <StartupScreen leaving={leaving} onContinue={slow && session && routeReady ? () => markReady(session) : undefined} onShown={shownLongEnough ? undefined : () => setShownAt(at => at ?? Date.now())} />
}
