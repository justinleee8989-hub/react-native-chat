import { reportChatTokenError } from '../../auth/chat-token.ts'
import type { Session } from '../../domain/types'
import type { MessageKey } from '../../i18n/translate.ts'
import { ProductError, ServerError } from '../../shared/product-error.ts'

/**
 * A signed-in call to the chat server (the chat token): a failure is its code, a reply that is not
 * one is `incomplete`. A feature that has its own words for these passes them in.
 */
export async function chatCall (
  session: Session,
  baseURL: string,
  path: string,
  body: unknown,
  request: typeof fetch = fetch,
  messages: { signIn?: MessageKey, incomplete?: MessageKey } = {}
) {
  if (!session.chatToken)
    throw new ProductError(messages.signIn ?? 'session.expired')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await request(`${baseURL.replace(/\/$/, '')}${path}`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', token: session.chatToken, operationID: `account-${Date.now()}` },
      body: JSON.stringify(body),
    })
    const result = await response.json()
    if (!response.ok || result?.errCode !== 0) {
      reportChatTokenError(session.chatToken, result?.errCode)
      throw result?.errCode ? new ServerError(result, response.status) : new ProductError(messages.incomplete ?? 'error.badResponse')
    }
    return result.data as unknown
  } finally {
    clearTimeout(timeout)
  }
}
