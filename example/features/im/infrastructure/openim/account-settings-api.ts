import type { Session } from '../../domain/types'
import { ProductError, ServerError } from '../../shared/product-error.ts'
import { call } from './account-profile-api.ts'

/** 意见反馈: the text, uploaded screenshots' URLs and where it was sent from. */
export async function sendFeedback (session: Session, baseURL: string, feedback: {
  content: string
  images: string[]
  appVersion: string
  system: string
  platform: number
}, request: typeof fetch = fetch) {
  await call(session, baseURL, '/user/feedback', feedback, request)
}

export interface LoginDevice {
  platformID: number
  platform: string
  deviceID: string
  loginTime: number
  online: boolean
}

/** 设备: the newest sign-in on each platform that is still signed in, newest first. */
export async function fetchLoginDevices (session: Session, baseURL: string, request: typeof fetch = fetch): Promise<LoginDevice[]> {
  const data = await call(session, baseURL, '/user/devices', {}, request) as { devices?: unknown } | null
  const devices = Array.isArray(data?.devices) ? data.devices : []
  return devices
    .filter((device): device is Record<string, unknown> => !!device && typeof device === 'object' && typeof (device as { platformID?: unknown }).platformID === 'number')
    .map(device => ({
      platformID: device.platformID as number,
      platform: typeof device.platform === 'string' ? device.platform : '',
      deviceID: typeof device.deviceID === 'string' ? device.deviceID : '',
      loginTime: typeof device.loginTime === 'number' ? device.loginTime : 0,
      online: device.online === true,
    }))
}

export async function signOutDevices (session: Session, baseURL: string, platformIDs: number[], request: typeof fetch = fetch) {
  await call(session, baseURL, '/user/devices/sign_out', { platformIDs }, request)
}

/** 注销账号: the account is deleted at the returned time (Unix ms) unless the user signs in again. */
export async function deleteAccount (session: Session, baseURL: string, verifyCode: string, request: typeof fetch = fetch) {
  const data = await call(session, baseURL, '/user/delete', { verifyCode }, request) as { deleteTime?: unknown } | null
  return typeof data?.deleteTime === 'number' ? data.deleteTime : 0
}

/** What a code sent to the account's email is for: 4 注销账号, 5 两步验证. */
export type AccountCodeUse = 4 | 5

/** Sends a code to the account's own email. */
export async function sendAccountCode (baseURL: string, email: string, usedFor: AccountCodeUse, platform: number, request: typeof fetch = fetch) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${baseURL.replace(/\/$/, '')}/account/code/send`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', operationID: `account-${Date.now()}` },
      body: JSON.stringify({ email, usedFor, platform }),
    })
    const result = await response.json()
    if (!result || typeof result.errCode !== 'number')
      throw new ProductError('error.badResponse')
    if (!response.ok || result.errCode)
      throw new ServerError(result, response.status)
  } finally {
    clearTimeout(timeout)
  }
}

/** 最后在线时间 as far as the viewer may see: exact (online, lastSeen) or only roughly (`recently`). */
export interface LastSeen {
  userID: string
  online: boolean
  /** Unix ms, 0 when unknown or not shown. */
  lastSeen: number
  recently?: 'recently' | 'week' | 'month' | 'long'
}

const roughly = ['recently', 'week', 'month', 'long'] as const

export async function fetchLastSeen (session: Session, baseURL: string, userIDs: string[], request: typeof fetch = fetch): Promise<LastSeen[]> {
  if (!userIDs.length)
    return []
  const data = await call(session, baseURL, '/user/last_seen', { userIDs }, request) as { users?: unknown } | null
  const users = Array.isArray(data?.users) ? data.users : []
  return users
    .filter((user): user is Record<string, unknown> => !!user && typeof user === 'object' && typeof (user as { userID?: unknown }).userID === 'string')
    .map(user => {
      const recently = roughly.find(value => value === user.recently)
      return {
        userID: user.userID as string,
        online: !recently && user.online === true,
        lastSeen: !recently && typeof user.lastSeen === 'number' && user.lastSeen > 0 ? user.lastSeen : 0,
        ...(recently ? { recently } : {}),
      }
    })
}

/** 两步验证: turns it on or changes the extra password; `password` is its md5. */
export async function setTwoStep (session: Session, baseURL: string, value: { password: string, hint: string, verifyCode: string, deviceID: string }, request: typeof fetch = fetch) {
  await call(session, baseURL, '/user/two_step/set', value, request)
}

export async function disableTwoStep (session: Session, baseURL: string, password: string, request: typeof fetch = fetch) {
  await call(session, baseURL, '/user/two_step/disable', { password }, request)
}

/** 自动删除消息 for one conversation, for everyone in it; 0 turns it off. */
export async function setConversationAutoDelete (session: Session, baseURL: string, conversationID: string, seconds: number, request: typeof fetch = fetch) {
  await call(session, baseURL, '/user/conversation/auto_delete', { conversationID, seconds }, request)
}
