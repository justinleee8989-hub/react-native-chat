import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync, CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto'
import { Directory, File, Paths } from 'expo-file-system'
import { getItemAsync, setItemAsync, WHEN_UNLOCKED_THIS_DEVICE_ONLY } from 'expo-secure-store'
import { encodeHex } from '../../e2ee/binary'

/**
 * Storage for what the app shows before it has signed in (the home list, with its decrypted
 * previews). Each value is a file sealed with AES-GCM under a key that stays in the keychain (this
 * device only, readable while unlocked), its storage key bound as associated data: what is shown
 * at once does not lie on the disk in plain text. A value that does not open throws, and the home
 * list then starts without it.
 */
const keyName = 'xim.home.key'
const keyOptions = { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY }
const maximumValue = 8 * 1024 * 1024
const folder = () => new Directory(Paths.document, 'xim-home')

let pendingKey: Promise<AESEncryptionKey> | undefined
function key () {
  pendingKey ??= (async () => {
    let stored = await getItemAsync(keyName, keyOptions)
    if (stored === null || !/^[a-f0-9]{64}$/.test(stored)) {
      // Values sealed under a lost key can never be read again.
      const files = folder()
      if (files.exists)
        files.delete()
      const random = await getRandomBytesAsync(32)
      stored = encodeHex(random)
      random.fill(0)
      await setItemAsync(keyName, stored, keyOptions)
    }
    return AESEncryptionKey.import(stored, 'hex')
  })().catch(error => {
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
