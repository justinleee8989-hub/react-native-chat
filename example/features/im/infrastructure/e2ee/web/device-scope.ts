import { encodeHex } from '../../../e2ee/binary.ts'
import { validEncryptionID } from '../../../e2ee/identity.ts'

export interface OpfsDeviceScope {
  userID: string
  deviceID: string
  baseURL: string
}

function accountService ({ userID, baseURL }: Pick<OpfsDeviceScope, 'userID' | 'baseURL'>) {
  if (!validEncryptionID(userID) || typeof baseURL !== 'string' || !baseURL || baseURL.length > 4096)
    throw new Error('Invalid encryption account or device')
  const url = new URL(baseURL)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.hash || url.search)
    throw new Error('Invalid encryption service')
  return baseURL.replace(/\/+$/, '')
}
async function hash (parts: string[]) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(parts)))
  return encodeHex(bytes)
}

/** Shared by the renderer keyring bridge and its dedicated storage worker. */
export async function encryptionDeviceScope (account: OpfsDeviceScope): Promise<string> {
  const service = accountService(account)
  if (!validEncryptionID(account.deviceID))
    throw new Error('Invalid encryption account or device')
  // A reset gets a new device ID and a separate database/key. The old database
  // remains addressable and is not overwritten merely by signing in again.
  return hash([service, `${account.userID}:${account.deviceID}`])
}

/** Account metadata owns the active pointer and retained-device list only. */
export async function encryptionAccountScope (account: Pick<OpfsDeviceScope, 'userID' | 'baseURL'>): Promise<string> {
  return hash([accountService(account), account.userID])
}
