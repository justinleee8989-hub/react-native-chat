import * as Crypto from 'expo-crypto'
import { storage } from '../infrastructure/storage/storage'

const key = 'openim-example-device-id-v1'
let cached: Promise<string> | undefined

/**
 * This install's ID, sent with each sign-in. The server trusts a device for 两步验证 by it, so
 * it is kept for good; a failed read or write only means this device is asked again.
 */
export function deviceID () {
  if (cached)
    return cached
  cached = (async () => {
    const saved = await storage.getItem(key).catch(() => null)
    if (saved)
      return saved
    const made = Crypto.randomUUID()
    await storage.setItem(key, made).catch(() => {})
    return made
  })()
  return cached
}
