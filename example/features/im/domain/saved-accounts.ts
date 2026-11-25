import type { Session } from './types'

/**
 * 多账号: the accounts signed in on this device, at most `maxAccounts`. Each keeps its login, so
 * switching to it needs no password; the one in use is the app's session.
 */
export interface SavedAccount {
  session: Session
  /** What it signs in with (its email). */
  account: string
  name?: string
  faceURL?: string
}

export const maxAccounts = 3

/** The list with this account updated where it is, or added last. */
export function withAccount (accounts: SavedAccount[], account: SavedAccount): SavedAccount[] {
  return accounts.some(item => item.session.userID === account.session.userID)
    ? accounts.map(item => item.session.userID === account.session.userID ? { ...item, ...account } : item)
    : [...accounts, account]
}

export function withoutAccount (accounts: SavedAccount[], userID: string) {
  return accounts.filter(item => item.session.userID !== userID)
}

/** Whether signing in as `userID` would make one account too many. */
export function accountsFull (accounts: SavedAccount[], userID: string) {
  return !accounts.some(item => item.session.userID === userID) && accounts.length >= maxAccounts
}

function isSession (value: unknown): value is Session {
  const session = value as Partial<Session> | null
  return !!session && typeof session.userID === 'string' && !!session.userID && typeof session.imToken === 'string' && !!session.imToken
}

/** The saved list as stored; anything damaged is left out. */
export function readSavedAccounts (raw: string | null): SavedAccount[] {
  if (!raw)
    return []
  try {
    const value = JSON.parse(raw) as unknown
    if (!Array.isArray(value))
      return []
    return value
      .filter((item): item is SavedAccount => !!item && isSession(item.session) && typeof item.account === 'string')
      .slice(0, maxAccounts)
      .map(item => ({
        session: item.session,
        account: item.account,
        ...(typeof item.name === 'string' ? { name: item.name } : {}),
        ...(typeof item.faceURL === 'string' ? { faceURL: item.faceURL } : {}),
      }))
  } catch {
    return []
  }
}
