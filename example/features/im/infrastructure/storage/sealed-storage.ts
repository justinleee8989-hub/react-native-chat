import { type AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { deviceKey } from './keychain'

/**
 * Sealed storage: each value is a file sealed with AES-GCM under a key that stays in the keychain
 * (`deviceKey`), its storage key bound as associated data, so it does not lie on the disk in plain
 * text (a backup, or anyone who can read the app's files, gets only the sealed bytes). A value that
 * does not open throws.
 *
 * `sealedStorage` holds what the app shows before it has signed in (the home list, with its
 * decrypted previews): it then starts without it. `secretStorage` holds the saved logins (their chat
 * and IM tokens) and `draftSealedStorage` the drafts of chats that keep theirs on the device
 * (docs/openim/FRONTEND_SECURITY_REVIEW_2026-12-24.md 中-4).
 */
const maximumValue = 8 * 1024 * 1024

export interface SealedStorage {
  getItem: (name: string) => Promise<string | null>
  setItem: (name: string, value: string) => Promise<void>
  removeItem: (name: string) => Promise<void>
}

export function createSealedStorage (keyName: string, folderName: string, label: string): SealedStorage {
  const folder = () => new Directory(Paths.document, folderName)
  let pendingKey: Promise<AESEncryptionKey> | undefined
  function key () {
    pendingKey ??= deviceKey(keyName, () => {
      // Values sealed under a lost key can never be read again: they go.
      const files = folder()
      if (files.exists)
        files.delete()
    }).catch(error => {
      pendingKey = undefined
      throw error
    })
    return pendingKey
  }
  const fileOf = async (name: string) => new File(folder(), `${await digestStringAsync(CryptoDigestAlgorithm.SHA256, name)}.bin`)
  const associated = (name: string) => new TextEncoder().encode(`${label}:${name}`)
  return {
    async getItem (name: string): Promise<string | null> {
      const file = await fileOf(name)
      if (!file.exists)
        return null
      const combined = await file.bytes()
      if (combined.byteLength > maximumValue)
        return null
      const plain = await aesDecryptAsync(AESSealedData.fromCombined(combined), await key(), { additionalData: associated(name) })
      try {
        return new TextDecoder().decode(plain)
      } finally {
        plain.fill(0)
      }
    },
    async setItem (name: string, value: string) {
      const plain = new TextEncoder().encode(value)
      try {
        const sealed = await aesEncryptAsync(plain, await key(), { additionalData: associated(name) })
        folder().create({ intermediates: true, idempotent: true })
        const file = await fileOf(name)
        const temporary = new File(folder(), `${file.name}.part`)
        await temporary.write(await sealed.combined())
        temporary.move(file, { overwrite: true })
      } finally {
        plain.fill(0)
      }
    },
    async removeItem (name: string) {
      const file = await fileOf(name)
      if (file.exists)
        file.delete()
    },
  }
}

export const sealedStorage = createSealedStorage('xim.home.key', 'xim-home', 'xim-home')
export const secretStorage = createSealedStorage('xim.session.key', 'xim-session', 'xim-session')
export const draftSealedStorage = createSealedStorage('xim.drafts.key', 'xim-drafts', 'xim-drafts')
