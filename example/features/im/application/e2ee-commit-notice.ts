import { validEncryptionConversation } from '../e2ee/identity.ts'

export function e2eeDevicesChanged (data: unknown, ownUserID: string | undefined): boolean {
  return accountHint(data, ownUserID, 'xim.e2ee.devices')
}

function accountHint (data: unknown, ownUserID: string | undefined, key: string): boolean {
  if (!ownUserID)
    return false
  try {
    const event = (typeof data === 'string' ? JSON.parse(data) : data) as { key?: unknown, data?: unknown } | null
    if (event?.key !== key)
      return false
    const payload = (typeof event.data === 'string' ? JSON.parse(event.data) : event.data) as { userID?: unknown } | null
    return payload?.userID === ownUserID
  } catch {
    return false
  }
}


/** A member change in an encrypted group: fetch the key state, and rotate if someone left. */
export function e2eeRosterConversation (data: unknown): string | undefined {
  try {
    const event = typeof data === 'string' ? JSON.parse(data) : data
    if (event?.key !== 'xim.e2ee.roster')
      return
    const payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
    return validEncryptionConversation(payload?.conversationID) ? payload.conversationID : undefined
  } catch {
    return undefined
  }
}

/** A group has a new key version, or the server holds copies for this account (group-key design). */
export function e2eeGroupKeyConversation (data: unknown): string | undefined {
  try {
    const event = typeof data === 'string' ? JSON.parse(data) : data
    if (event?.key !== 'xim.e2ee.groupkey')
      return
    const payload = typeof event.data === 'string' ? JSON.parse(event.data) : event.data
    return validEncryptionConversation(payload?.conversationID) ? payload.conversationID : undefined
  } catch {
    return undefined
  }
}
