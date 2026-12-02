import { AppState } from 'react-native'
import { CryptoDigestAlgorithm, digest, getRandomBytes } from 'expo-crypto'
import type { Session } from '../domain/types'
import { getEncryptionSession } from '../infrastructure/openim/client'

/** This phone's pairing pieces for approving a new device from a prompt. */
export async function openPairingRequests (session: Session, chatURL: string, current: () => boolean) {
  const owner = await getEncryptionSession({ session, baseURL: chatURL, current })
  const { deviceID } = await owner.session()
  return {
    deviceID,
    sha256: async (bytes: Uint8Array) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, bytes.slice())),
    random: (length: number) => getRandomBytes(length),
    approve: (qr: string) => owner.actions.approvePairing(qr, () => current() && AppState.currentState === 'active'),
  }
}
