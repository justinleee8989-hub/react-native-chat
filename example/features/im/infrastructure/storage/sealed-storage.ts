import { type AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { deviceKey } from './keychain'

/**
 * Storage for what the app shows before it has signed in (the home list, with its decrypted
 * previews). Each value is a file sealed with AES-GCM under a key that stays in the keychain
 * (`deviceKey`), its storage key bound as associated data: what is shown at once does not lie on
 * the disk in plain text. A value that does not open throws, and the home list then starts
 * without it.
 */
const keyName = 'xim.home.key'
const maximumValue = 8 * 1024 * 1024
const folder = () => new Directory(Paths.document, 'xim-home')

let pendingKey: Promise<AESEncryptionKey> | undefined
function key () {
  pendingKey ??= deviceKey(keyName, () => {
    // Values sealed under a lost key can never be read again: only shown before signing in, they go.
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
const associated = (name: string) => new TextEncoder().encode(`xim-home:${name}`)

export const sealedStorage = {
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
