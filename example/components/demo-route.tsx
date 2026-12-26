import type { ComponentType } from 'react'
import { Redirect } from 'expo-router'

/**
 * The library's demo screens (/explore, /chat/…, /modal) are for development: a release build sends
 * a link to them (`xim://explore`) to the app's home instead, so another app cannot open screens that
 * load outside pictures (FRONTEND_SECURITY_REVIEW_2026-12-24.md 低-2). EXPO_PUBLIC_DEMO_ROUTES=1 keeps
 * them in a release build.
 */
export const demoRoutesEnabled = __DEV__ || process.env.EXPO_PUBLIC_DEMO_ROUTES === '1'

export function demoRoute<P extends object> (Screen: ComponentType<P>) {
  function DemoRoute (props: P) {
    return demoRoutesEnabled ? <Screen {...props} /> : <Redirect href='/' />
  }
  return DemoRoute
}
