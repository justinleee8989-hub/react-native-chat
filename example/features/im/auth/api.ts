import md5 from 'md5'
import type { Session } from '../domain/types'
import { chatCall } from '../infrastructure/openim/chat-api.ts'
import { ProductError, ServerError } from '../shared/product-error.ts'
import { normalizeAccount } from './email.ts'

/** ChatServer owns authentication; IM tokens must only be used by the IM SDK. */
export async function authenticate (
  account: string,
  password: string,
  baseURL: string,
  platform: number,
  request: typeof fetch = fetch,
  /**
   * `deviceID` is this install's; on a device two-step verification does not trust yet, the
   * extra password, or an email code that turns it off. `deferIM` signs in without the IM token,
   * which `requestIMToken` takes later: taking it signs out this account's other device of the
   * same platform, so a new device first gets that device to let it into encryption. The session
   * then has an empty `imToken`.
   */
  extra: { deviceID?: string, twoStepPassword?: string, twoStepResetCode?: string, deferIM?: boolean } = {}
): Promise<Session & { deletionCanceled?: boolean, approvalRequired?: boolean }> {
  account = normalizeAccount(account)
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${baseURL.replace(/\/$/, '')}/account/login`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', operationID: `login-${Date.now()}` },
      body: JSON.stringify({
        account,
        email: account.includes('@') ? account : '',
        password: md5(password),
        platform,
        deviceID: extra.deviceID || '',
        verifyCode: '',
        ...(extra.twoStepPassword ? { twoStepPassword: md5(extra.twoStepPassword) } : {}),
        ...(extra.twoStepResetCode ? { twoStepResetCode: extra.twoStepResetCode } : {}),
        ...(extra.deferIM ? { deferIM: true } : {}),
        areaCode: '',
        phoneNumber: '',
      }),
    }).catch(error => {
      // No answer at all, as on the first sign-in after install while iOS still asks for local
      // network access, or none within the timeout (the only thing that aborts this request): say
      // it as a connection problem, not as a generic failure. It is not tried again, as a request
      // that did reach the server would revoke the second one's token.
      throw isNetworkFailure(error) || controller.signal.aborted ? new ProductError('auth.network') : error
    })
    const result = await response.json()
    // 20001 (wrong account or password) and the rest are explained by their code.
    if (!response.ok || result.errCode)
      throw new ServerError(result, response.status)
    const data = result.data
    if (
      !data ||
      !['userID', 'chatToken', ...(extra.deferIM ? [] : ['imToken'])].every(
        key => typeof data[key] === 'string' && data[key].length > 0
      )
    )
      throw new ProductError('auth.badLoginResponse')
    return {
      userID: data.userID,
      imToken: typeof data.imToken === 'string' ? data.imToken : '',
      chatToken: data.chatToken,
      ...(data.deletionCanceled === true ? { deletionCanceled: true } : {}),
      // The account has encryption: this sign-in reaches nothing until one of the account's
      // devices approves it (/e2ee/session/approve), and it gets no IM token before that.
      ...(data.approvalRequired === true ? { approvalRequired: true } : {}),
    }
  } finally {
    clearTimeout(timeout)
  }
}

/** The IM token of a sign-in made with `deferIM`; the same platform's other device is signed out now. */
export async function requestIMToken (session: Session, baseURL: string, platform: number, request: typeof fetch = fetch): Promise<Session> {
  const data = await chatCall(session, baseURL, '/account/im_token', { platform }, request) as { imToken?: unknown } | null
  if (typeof data?.imToken !== 'string' || !data.imToken)
    throw new ProductError('auth.badLoginResponse')
  return { ...session, imToken: data.imToken }
}

/**
 * No answer came at all (no network, refused, blocked). React Native's and the browser's fetch
 * reject with a TypeError; expo/fetch, the global fetch on iOS and Android since Expo 58, rejects
 * with a FetchError whose message it always starts with "fetch failed:".
 */
const isNetworkFailure = (error: unknown) =>
  error instanceof TypeError || (error instanceof Error && error.message.startsWith('fetch failed:'))
