import { AESEncryptionKey, getRandomBytesAsync } from 'expo-crypto'
import { AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY, getItemAsync, setItemAsync } from 'expo-secure-store'
import { encodeHex } from '../../e2ee/binary'

/**
 * The keychain items of the stores that hold this device's keys (`sealed-storage.ts`,
 * `e2ee/key-stores.native.ts`): this device only, and readable once the iPhone has been unlocked
 * after it started, also while it is locked again. A call answered from the lock screen (the
 * system's call banner, docs/openim/IOS_CALLKIT_DESIGN_2026-12-23.md) signs in and opens the
 * call's keys with it.
 */
export const keychainOptions = { keychainAccessible: AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY }

/**
 * The AES-256 key kept in the keychain as `name`, made when there is none. `lost` runs before one
 * is made, `invalid` when what was there is not a key: what was sealed under a key that is gone can
 * never be read again, and `lost` clears it away, or throws to keep it (no key is made then).
 */
export async function deviceKey (name: string, lost: (invalid: boolean) => void) {
  let stored = await getItemAsync(name, keychainOptions)
  if (stored !== null && /^[a-f0-9]{64}$/.test(stored)) {
    keepReadableWhileLocked(name, stored)
  } else {
    lost(stored !== null)
    const random = await getRandomBytesAsync(32)
    stored = encodeHex(random)
    random.fill(0)
    await setItemAsync(name, stored, keychainOptions)
  }
  return AESEncryptionKey.import(stored, 'hex')
}

const moved = new Set<string>()
/**
 * An item saved before 2026-12-23 was readable only while unlocked: read, it is saved again at
 * `keychainOptions`, which changes its level. Once per launch. Only the test phones still have
 * such items (nothing was released before): remove this once they have all been opened again.
 */
function keepReadableWhileLocked (name: string, value: string) {
  if (moved.has(name))
    return
  moved.add(name)
  void setItemAsync(name, value, keychainOptions).catch(() => {
    moved.delete(name)
  })
}
