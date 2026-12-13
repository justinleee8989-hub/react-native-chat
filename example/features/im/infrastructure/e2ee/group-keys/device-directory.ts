import { decodeBytes, encodeBytes } from '../../../e2ee/binary.ts'
import type { DirectoryEntry, KeyAPI } from './key-api.ts'
import type { KeysPort } from './keys-port.ts'

const freshFor = 5 * 60 * 1000
/** After the server was not reached, how long the kept read is used without asking it again. */
const retryAfter = 30 * 1000

/** A read of an account's devices, kept on this device sealed with the other key records. */
export interface DirectoryRecord { entry: DirectoryEntry, at: number }
export interface DirectoryStore {
  read: (userID: string) => Promise<DirectoryRecord | undefined>
  write: (userID: string, record: DirectoryRecord) => Promise<void>
}

const b64 = (value: Uint8Array) => encodeBytes(new Uint8Array(value).buffer)
const raw = (value: unknown, length?: number, max = 4096) => new Uint8Array(decodeBytes(value, length, max))
/** A record as plain JSON, for the stores. */
export function encodeDirectoryRecord ({ entry, at }: DirectoryRecord) {
  return { at, entry: { userID: entry.userID, sskPublic: b64(entry.sskPublic),
    previousSsks: entry.previousSsks.map(previous => ({ sskPublic: b64(previous.sskPublic), until: previous.until })),
    devices: entry.devices.map(device => ({ deviceID: device.deviceID, dskPublic: b64(device.dskPublic), encryptionPublic: b64(device.encryptionPublic),
      certificate: b64(device.certificate), platform: device.platform, active: device.active, issuedAt: device.issuedAt })),
    revocations: entry.revocations.map(revoked => ({ deviceID: revoked.deviceID, signature: b64(revoked.signature), createdAt: revoked.createdAt })) } }
}
/** A stored record read back; anything malformed reads as none. Every key in it is checked again
 * (certificates, revocations) each time it is used, as one read from the server is. */
export function decodeDirectoryRecord (value: any, userID: string): DirectoryRecord | undefined {
  try {
    const entry = value?.entry
    if (!Number.isFinite(value?.at) || entry?.userID !== userID || !Array.isArray(entry.devices) || !Array.isArray(entry.previousSsks) || !Array.isArray(entry.revocations))
      return undefined
    return { at: value.at, entry: { userID, sskPublic: raw(entry.sskPublic, 32),
      previousSsks: entry.previousSsks.map((previous: any) => ({ sskPublic: raw(previous.sskPublic, 32), until: Number(previous.until) })),
      devices: entry.devices.map((device: any) => ({ deviceID: String(device.deviceID), dskPublic: raw(device.dskPublic, 32), encryptionPublic: raw(device.encryptionPublic, 32),
        certificate: device.certificate ? raw(device.certificate) : new Uint8Array(), platform: typeof device.platform === 'string' ? device.platform : '',
        active: device.active === true, issuedAt: Number(device.issuedAt) })),
      revocations: entry.revocations.map((revoked: any) => ({ deviceID: String(revoked.deviceID), signature: raw(revoked.signature, 64), createdAt: Number(revoked.createdAt) })) } }
  } catch {
    return undefined
  }
}

/** Finds the signing key of the device that sent a message. A device counts only when its
 * certificate verifies under the sender account's signing key, and a revoked device only for
 * messages sent before its signed revocation. After an account reset, devices certified by a
 * replaced signing key count only for messages sent before the reset.
 *
 * What the server last said of an account's devices is kept (`store`) and used when the server
 * cannot be reached: offline, a read older than 5 minutes failed, and every message in the chat,
 * this account's own included, showed as 这条消息暂时无法显示; after a restart offline, all of them
 * (the iPhone, 2026-12-12). A device revoked since that read can only be learned of online, and
 * no message reaches this device offline. A device not in the kept read is looked for on the
 * server, and its message waits for it as before (`signer`). `offline`: the app knows the server
 * cannot be reached, and the kept read is used without asking it.
 */
export function createDeviceDirectory (api: Pick<KeyAPI, 'deviceFind'>, keys: Pick<KeysPort, 'verifyDevice' | 'verifyDeviceRevocation'>, {
  now = () => Date.now(),
  store,
  offline,
}: { now?: () => number, store?: () => Promise<DirectoryStore | undefined>, offline?: () => boolean } = {}) {
  const entries = new Map<string, { entry?: DirectoryEntry, at: number, pending?: Promise<DirectoryEntry | undefined> }>()
  // A read kept from before `forget` is read again before it is used, and used only if that fails.
  const forgotten = new Map<string, number>()
  let forgottenAll = -Infinity
  const restoring = new Map<string, Promise<void>>()
  // When the server was last not reached, by account. Messages open one after another: offline,
  // each asked it again and waited for that to fail (2-4s on the Xiaomi's mobile data), and a chat
  // of 50 messages opened after 145s (2026-12-12).
  const unreached = new Map<string, number>()
  /** `at`, or 0 (to be read again) if the account was forgotten since. */
  const kept = (userID: string, at: number) => at > Math.max(forgottenAll, forgotten.get(userID) ?? -Infinity) ? at : 0
  const restore = (userID: string) => {
    let work = restoring.get(userID)
    if (!work) {
      work = (async () => {
        const record = await (await store?.())?.read(userID)
        if (record && !entries.has(userID))
          entries.set(userID, { entry: record.entry, at: kept(userID, record.at) })
      })().catch(() => {})
      restoring.set(userID, work)
    }
    return work
  }
  const fetch = (userID: string) => {
    const previous = entries.get(userID)
    const pending = api.deviceFind([userID]).then(found => {
      const entry = found.find(item => item.userID === userID)
      const at = now()
      unreached.delete(userID)
      entries.set(userID, { entry, at })
      if (entry)
        void store?.().then(target => target?.write(userID, { entry, at })).catch(() => {})
      return entry
    }, error => {
      unreached.set(userID, now())
      if (previous?.entry)
        entries.set(userID, { entry: previous.entry, at: kept(userID, previous.at) })
      else
        entries.delete(userID)
      throw error
    })
    entries.set(userID, { entry: previous?.entry, at: previous?.at ?? 0, pending })
    return pending
  }
  /** `refresh`: from the server, or fail; otherwise a read under 5 minutes old, or from the server,
   * or, the server not reached, the last read kept. */
  const load = async (userID: string, refresh: boolean): Promise<DirectoryEntry | undefined> => {
    if (!entries.has(userID))
      await restore(userID)
    const cached = entries.get(userID)
    if (cached && !cached.pending && !refresh && now() - cached.at < freshFor)
      return cached.entry
    const failed = unreached.get(userID)
    if (cached?.entry && !cached.pending && !refresh && failed !== undefined && now() - failed < retryAfter)
      return cached.entry
    // Known to be offline: the kept read, without asking. Past `retryAfter` the first message opened
    // asked again and waited for that to fail, 2-4s on the Xiaomi's mobile data, and a chat opened
    // 90s into a cold start offline stayed blank that long (2026-12-12). Online it is asked as before.
    if (cached?.entry && !cached.pending && !refresh && offline?.())
      return cached.entry
    const reading = cached?.pending ?? fetch(userID)
    if (refresh)
      return reading
    return reading.catch(error => {
      const last = entries.get(userID)?.entry
      if (last)
        return last
      throw error
    })
  }
  // Whether a key signed a device's certificate, per device read: the answer depends only on the
  // two, and every message from that device asked it again (opening a chat checked the same
  // certificate once per message, up to fifty, Xiaomi 2026-12-12). A new read of the directory starts afresh.
  const verified = new WeakMap<object, Map<Uint8Array, Promise<boolean>>>()
  const certifiedBy = (candidate: Uint8Array, userID: string, deviceID: string, device: DirectoryEntry['devices'][number]) => {
    let answers = verified.get(device)
    if (!answers) {
      answers = new Map()
      verified.set(device, answers)
    }
    let answer = answers.get(candidate)
    if (!answer) {
      answer = keys.verifyDevice(candidate, userID, deviceID, device.dskPublic, device.encryptionPublic, device.issuedAt!, device.certificate)
      answers.set(candidate, answer)
      // A failure is not remembered: the next message asks again.
      answer.catch(() => answers.delete(candidate))
    }
    return answer
  }
  const check = async (entry: DirectoryEntry | undefined, userID: string, deviceID: string, sentAt: number) => {
    const device = entry?.devices.find(item => item.deviceID === deviceID)
    if (!entry || !device || !device.issuedAt)
      return undefined
    let signer: Uint8Array | undefined
    for (const candidate of [entry.sskPublic, ...entry.previousSsks.filter(previous => sentAt < previous.until).map(previous => previous.sskPublic)])
      if (await certifiedBy(candidate, userID, deviceID, device)) {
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
    /** Read the account's devices (every account's) from the server before using them again. */
    forget (userID?: string) {
      const at = now()
      if (userID === undefined)
        forgottenAll = at
      else
        forgotten.set(userID, at)
      for (const [id, cached] of entries)
        if (userID === undefined || id === userID)
          entries.set(id, { entry: cached.entry, at: 0 })
    },
  }
}
export type DeviceDirectory = ReturnType<typeof createDeviceDirectory>
