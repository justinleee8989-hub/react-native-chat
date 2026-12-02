import { Platform } from 'react-native'
import { captureOpenIMSession } from '../application/store'
import type { Session } from '../domain/types'
import { getEncryptionSession } from '../infrastructure/openim/client'
import { updateAccountKeys } from './account-keys'

/**
 * Makes this browser ready for encryption without asking: the first device of an account creates
 * the account keys on its own and keeps the recovery code in this device's key store (the user
 * can read it later from settings). A later device of an existing account needs another device
 * or the recovery code, so it reports 'setup'. An insecure origin never has encryption.
 */
export async function prepareEncryption (session: Session, chatURL: string): Promise<'ready' | 'setup'> {
  if (Platform.OS === 'web' && !globalThis.isSecureContext)
    return 'setup'
  const auth = { session, baseURL: chatURL, current: captureOpenIMSession(session.userID) }
  const owner = await getEncryptionSession(auth)
  let status = await owner.actions.status()
  if (status.enrollment === 'new')
    status = await owner.actions.enable()
  if (status.enrollment !== 'active')
    return 'setup'
  // A revocation that stopped half way finishes in the background.
  void updateAccountKeys(owner).catch(() => {})
  return 'ready'
}
