import { admits } from '../domain/account-profile'
import { formatGroupInvitation } from '../domain/group-invitation'
import type { Session } from '../domain/types'
import { fetchPublicProfiles } from './account-profile'
import { openConversation, sendTextChecked } from './store'

/** The server's refusal of a group invitation (谁能拉我进群). */
export const refuseGroupInviteCode = 20208

/**
 * Splits the people picked for a group (all the inviter's friends) into those who let the
 * inviter add them and those who want an invitation instead. Without the chat server everyone is
 * tried directly; the server still refuses whom it must.
 */
export async function sortInvitees (session: Session, chatURL: string, userIDs: string[]) {
  const profiles = await fetchPublicProfiles(session, chatURL, userIDs).catch(() => [])
  const refused = new Set(profiles
    .filter(profile => !admits(profile.allowGroupInvite, true))
    .map(profile => profile.userID))
  return { direct: userIDs.filter(id => !refused.has(id)), invite: userIDs.filter(id => refused.has(id)) }
}

/** Who a refusal names (the server lists them), or undefined when it is not one. */
export function refusedInvitees (error: unknown, asked: string[]): string[] | undefined {
  const value = error as { errCode?: unknown, code?: unknown, errDlt?: unknown } | null
  if (Number(value?.errCode ?? value?.code) !== refuseGroupInviteCode)
    return
  const named = typeof value?.errDlt === 'string' ? value.errDlt.split(',').filter(id => asked.includes(id)) : []
  return named.length ? named : asked
}

/** Sends each person an invitation card in their chat; returns those it could not reach. */
export async function sendGroupInvitations (groupID: string, name: string, userIDs: string[]) {
  const text = formatGroupInvitation({ groupID, name })
  const failed: string[] = []
  for (const userID of userIDs) 
    try {
      await sendTextChecked(await openConversation(userID), text)
    } catch {
      failed.push(userID)
    }
  
  return failed
}
