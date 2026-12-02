import { useLayoutEffect } from 'react'
import { usePathname } from 'expo-router'
import { diagnosticsEnabled } from '../shared/diagnostics'
import { startupDiagnostics } from './startup-diagnostics'

function useObservedCover (account: string, hidden: boolean) {
  useLayoutEffect(() => {
    if (hidden)
      startupDiagnostics.coverHidden(account)
  }, [account, hidden])
}
function useUnobserved () {}
function useUnobservedChat (): undefined {
  return undefined
}

function routeMatches (path: string, id: string) {
  const prefix = '/chats/'
  if (!path.startsWith(prefix))
    return false
  const tail = path.slice(prefix.length)
  if (!tail || tail.includes('/'))
    return false
  try {
    return decodeURIComponent(tail) === id
  } catch {
    return false
  }
}
function useObservedChat (account: string, id: string) {
  const path = usePathname()
  useLayoutEffect(() => {
    // Prefetched pages may commit off-screen. Require the actual product route.
    if (routeMatches(path, id))
      startupDiagnostics.chat(account, id, 'chat-route-commit')
  }, [account, id, path])
  return routeMatches(path, id) ? 'xim-startup-chat' : undefined
}

export const useStartupCoverDiagnostics: typeof useObservedCover = diagnosticsEnabled ? useObservedCover : useUnobserved
export const useStartupChatDiagnostics: typeof useObservedChat = diagnosticsEnabled ? useObservedChat : useUnobservedChat
