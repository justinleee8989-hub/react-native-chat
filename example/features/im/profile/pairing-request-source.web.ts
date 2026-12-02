import type { Session } from '../domain/types'
import { getEncryptionSession } from '../infrastructure/openim/client.web'

/** This browser's pairing pieces for approving a new device from a prompt. */
export async function openPairingRequests (session: Session, chatURL: string, current: () => boolean) {
  const auth = { session, baseURL: chatURL, current }
  const owner = await getEncryptionSession(auth)
  const { deviceID } = await owner.session()
  return {
    deviceID,
    sha256: async (bytes: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.slice())),
    random: (length: number) => crypto.getRandomValues(new Uint8Array(length)),
    approve: (qr: string) => owner.actions.approvePairing(qr, () => current() && document.visibilityState === 'visible'),
  }
}
