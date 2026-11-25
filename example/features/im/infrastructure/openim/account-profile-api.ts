import {
  accountProfileUpdate,
  readAccountProfile,
  readPublicProfile,
  type AccountProfile,
  type AccountProfilePatch,
  type PublicProfile,
} from '../../domain/account-profile.ts'
import type { Session } from '../../domain/types'
import { ProductError, ServerError } from '../../shared/product-error.ts'

/** A signed-in call to the chat server; a failure is its code, a reply that is not one is ours. */
export async function call (session: Session, baseURL: string, path: string, body: unknown, request: typeof fetch) {
  if (!session.chatToken)
    throw new ProductError('selfProfile.signInFirst')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${baseURL.replace(/\/$/, '')}${path}`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', token: session.chatToken, operationID: `account-${Date.now()}` },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok || result?.errCode !== 0)
      throw result?.errCode ? new ServerError(result, response.status) : new ProductError('selfProfile.incomplete')
    return result.data as unknown
  } finally {
    clearTimeout(timeout)
  }
}

/** The signed-in user's own bio, birthday, gender and privacy settings. */
export async function fetchAccountProfile (session: Session, baseURL: string, request: typeof fetch = fetch): Promise<AccountProfile> {
  const data = await call(session, baseURL, '/user/self', {}, request)
  if (!data || typeof data !== 'object' || (data as { userID?: unknown }).userID !== session.userID)
    throw new ProductError('selfProfile.incomplete')
  return readAccountProfile(data as Record<string, unknown>)
}

export async function updateAccountProfile (session: Session, baseURL: string, patch: AccountProfilePatch, request: typeof fetch = fetch) {
  await call(session, baseURL, '/user/update', accountProfileUpdate(session.userID, patch), request)
}

/**
 * Other users' profiles as the server lets this user see them (a birthday they keep from the
 * viewer comes back as 0). Users the chat server does not know are left out.
 */
export async function fetchPublicProfiles (session: Session, baseURL: string, userIDs: string[], request: typeof fetch = fetch): Promise<PublicProfile[]> {
  if (!userIDs.length)
    return []
  const data = await call(session, baseURL, '/user/find/public', { userIDs }, request) as { users?: unknown } | null
  const users = Array.isArray(data?.users) ? data.users : []
  return users
    .filter((user): user is Record<string, unknown> => !!user && typeof user === 'object' && typeof (user as { userID?: unknown }).userID === 'string')
    .map(readPublicProfile)
}
