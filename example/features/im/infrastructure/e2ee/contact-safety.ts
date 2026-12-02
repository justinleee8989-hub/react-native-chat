import { captureOpenIMSession } from '../../application/store'
import { getEncryptionSession } from '../openim/client'
import { bindAccountTransport } from './account-context'
import type { E2EETransport } from './api-transport'
import type { inspectContactSafety } from './group-keys/contact-safety'

export type ContactSafety = Awaited<ReturnType<typeof inspectContactSafety>>

export async function loadContactSafety (auth: E2EETransport, peer: string, proof?: string): Promise<ContactSafety> {
  auth = bindAccountTransport(auth)
  if (!auth.current())
    throw new Error('The signed-in account changed')
  // The account owner outlives this screen. Cancellation applies to the action.
  const owner = await getEncryptionSession({ ...auth, current: captureOpenIMSession(auth.session.userID) })
  if (!auth.current())
    throw new Error('The signed-in account changed')
  return owner.actions.contactSafety(peer, proof, auth.current)
}
