import type { DirectoryEntry, KeyAPI } from './key-api.ts'
import type { KeysPort } from './keys-port.ts'

const freshFor = 5 * 60 * 1000

/** Finds the signing key of the device that sent a message. A device counts only when its
 * certificate verifies under the sender account's signing key, and a revoked device only for
 * messages sent before its signed revocation. After an account reset, devices certified by a
 * replaced signing key count only for messages sent before the reset.
 */
export function createDeviceDirectory (api: Pick<KeyAPI, 'deviceFind'>, keys: Pick<KeysPort, 'verifyDevice' | 'verifyDeviceRevocation'>, now = () => Date.now()) {
  const entries = new Map<string, { entry?: DirectoryEntry, at: number, pending?: Promise<DirectoryEntry | undefined> }>()
  const load = async (userID: string, refresh: boolean) => {
    const cached = entries.get(userID)
    if (cached?.pending)
      return cached.pending
    if (cached && !refresh && now() - cached.at < freshFor)
      return cached.entry
    const pending = api.deviceFind([userID]).then(found => {
      const entry = found.find(item => item.userID === userID)
      entries.set(userID, { entry, at: now() })
      return entry
    }, error => {
      entries.delete(userID)
      throw error
    })
    entries.set(userID, { ...cached, at: cached?.at ?? 0, pending })
    return pending
  }
  const check = async (entry: DirectoryEntry | undefined, userID: string, deviceID: string, sentAt: number) => {
    const device = entry?.devices.find(item => item.deviceID === deviceID)
    if (!entry || !device || !device.issuedAt)
      return undefined
    let signer: Uint8Array | undefined
    for (const candidate of [entry.sskPublic, ...entry.previousSsks.filter(previous => sentAt < previous.until).map(previous => previous.sskPublic)])
      if (await keys.verifyDevice(candidate, userID, deviceID, device.dskPublic, device.encryptionPublic, device.issuedAt, device.certificate)) {
        signer = candidate
        break
      }
    if (!signer)
      return undefined
    for (const revoked of entry.revocations)
      if (revoked.deviceID === deviceID && revoked.createdAt <= sentAt
        && await keys.verifyDeviceRevocation(signer, userID, deviceID, revoked.createdAt, revoked.signature))
        return undefined
    return device.dskPublic
  }
  return {
    /** The device's verified signing key, or undefined if it is unknown or was revoked by then. */
    async signer (userID: string, deviceID: string, sentAt: number): Promise<Uint8Array | undefined> {
      const found = await check(await load(userID, false), userID, deviceID, sentAt)
      // A device registered or revoked since the cached read: look once more.
      return found ?? check(await load(userID, true), userID, deviceID, sentAt)
    },
    async devices (userID: string) {
      return (await load(userID, true))?.devices ?? []
    },
    forget (userID?: string) {
      if (userID === undefined)
        entries.clear()
      else
        entries.delete(userID)
    },
  }
}
export type DeviceDirectory = ReturnType<typeof createDeviceDirectory>
