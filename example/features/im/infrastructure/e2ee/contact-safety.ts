import { captureOpenIMSession } from '../../application/store'
import type { Session } from '../../domain/types'
import { contactSecurityKey } from '../../e2ee/contact-security'
import { getEncryptionSession } from '../openim/client'
import { bindAccountTransport } from './account-context'
import type { E2EETransport } from './api-transport'
import type { ContactSafetyAction, inspectContactSafety } from './group-keys/contact-safety'

export type ContactSafety = Awaited<ReturnType<typeof inspectContactSafety>>
export type { ContactSafetyAction }

/** The safety number with `peer`; `action` checks a compared number or code, or takes a changed key. */
export async function loadContactSafety (auth: E2EETransport, peer: string, action?: ContactSafetyAction): Promise<ContactSafety> {
  auth = bindAccountTransport(auth)
  if (!auth.current())
    throw new Error('The signed-in account changed')
  // The account owner outlives this screen. Cancellation applies to the action.
  const owner = await getEncryptionSession({ ...auth, current: captureOpenIMSession(auth.session.userID) })
  if (!auth.current())
    throw new Error('The signed-in account changed')
  return owner.actions.contactSafety(peer, auth.current, action)
}

/** When each contact's key was last compared on opening their chat, and the session that did it. */
const checked = new Map<string, { at: number, current: () => boolean }>()
const checkInterval = 10 * 60_000
/**
 * Opening a one-to-one chat compares the contact's account key with the one this device recorded
 * (FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-6): a change shows in the chat (`contact-security.ts`)
 * without visiting 安全码. At most every 10 minutes per contact; a check counts only while the
 * session that made it is current, so after signing out or switching accounts the next opening
 * compares again. A failed check does not count.
 */
export function checkContactIdentity (auth: { session: Session, baseURL: string }, peerID: string) {
  for (const [key, entry] of checked)
    if (!entry.current())
      checked.delete(key)
  const key = contactSecurityKey(auth, peerID)
  const last = checked.get(key)
  if (last && Date.now() - last.at < checkInterval)
    return
  const current = captureOpenIMSession(auth.session.userID)
  const entry = { at: Date.now(), current }
  checked.set(key, entry)
  void loadContactSafety({ ...auth, current }, peerID).catch(() => {
    if (checked.get(key) === entry)
      checked.delete(key)
  })
}
