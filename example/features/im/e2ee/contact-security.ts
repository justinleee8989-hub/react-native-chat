type Scope = { baseURL: string, session: { userID: string } }
type Warning = 'changed' | 'verifiedChanged'
const changed = new Map<string, Warning>()
const listeners = new Map<string, Set<() => void>>()
export const contactSecurityKey = (scope: Scope, peerID: string) => JSON.stringify([scope.baseURL.replace(/\/+$/, ''), scope.session.userID, peerID])
export const contactSecuritySnapshot = (key: string) => changed.has(key)
export const contactSecurityWarning = (key: string) => changed.get(key)
export function subscribeContactSecurity (key: string, listener: () => void) {
  let group = listeners.get(key)
  if (!group) {
    group = new Set()
    listeners.set(key, group)
  }
  group.add(listener)
  return () => {
    group.delete(listener)
    if (!group.size)
      listeners.delete(key)
  }
}
export function publishContactSecurity (scope: Scope, peerID: string, value: boolean, previouslyVerified = false) {
  const key = contactSecurityKey(scope, peerID)
  const warning = value ? (previouslyVerified ? 'verifiedChanged' : 'changed') : undefined
  if (changed.get(key) === warning)
    return
  if (warning)
    changed.set(key, warning)
  else
    changed.delete(key)
  listeners.get(key)?.forEach(listener => listener())
}
export function clearContactSecurity (scope: Scope) {
  for (const key of changed.keys()) {
    const [server, user, peer] = JSON.parse(key) as string[]
    if (server === scope.baseURL.replace(/\/+$/, '') && user === scope.session.userID)
      publishContactSecurity(scope, peer, false)
  }
}
