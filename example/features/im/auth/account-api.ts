import md5 from 'md5'
import { ProductError, ServerError } from '../shared/product-error.ts'
import { normalizeEmail } from './email.ts'

export type AccountMode = 'register' | 'reset'
export const emailVerificationEnabled = process.env.EXPO_PUBLIC_OPENIM_EMAIL_VERIFICATION_ENABLED === 'true'
export const isValidEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
interface AccountForm {
  mode: AccountMode
  email: string
  password: string
  code: string
  nickname?: string
  invitationCode?: string
}
/** Posts to the chat server's signed-out `/account/*` routes (codes, registering, resetting). */
export async function postAccount (baseURL: string, path: string, body: object, request: typeof fetch = fetch) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${baseURL.replace(/\/$/, '')}/account/${path}`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', operationID: `account-${Date.now()}` },
      body: JSON.stringify(body),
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

export function createAccountService (baseURL: string, platform: number, verificationEnabled: boolean, request: typeof fetch = fetch) {
  function check (email: string) {
    if (!verificationEnabled)
      throw new ProductError('auth.emailServiceOff')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new ProductError('auth.enterValidEmail')
  }
  const post = (path: string, body: object) => postAccount(baseURL, path, body, request)
  return {
    /** `encryptionReset` codes only authorize replacing lost encryption keys (chat usedFor 6; 4 is account deletion). */
    sendCode: async (typed: string, mode: AccountMode | 'encryptionReset', invitationCode: string) => {
      const email = normalizeEmail(typed)
      check(email)
      await post('code/send', { email, usedFor: { register: 1, reset: 2, encryptionReset: 6 }[mode], platform, invitationCode })
    },
    submit: async (typed: AccountForm) => {
      const form = { ...typed, email: normalizeEmail(typed.email) }
      check(form.email)
      if (!form.password || !form.code.trim() || (form.mode === 'register' && !form.nickname?.trim()))
        throw new ProductError('auth.fillRequired')
      if (form.mode === 'register')
        await post('register', { platform, autoLogin: false, verifyCode: form.code.trim(), invitationCode: form.invitationCode?.trim() || '', user: { email: form.email, nickname: form.nickname?.trim(), password: md5(form.password) } })
      else
        await post('password/reset', { email: form.email, verifyCode: form.code.trim(), password: md5(form.password) })
    },
  }
}
