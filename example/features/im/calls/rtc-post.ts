import type { Session } from '../domain/types'
import type { MessageKey } from '../i18n/translate.ts'
import { ProductError, ServerError } from '../shared/product-error.ts'

interface Answer { errCode?: number, errMsg?: string, data?: any }

/**
 * Posts to one of the chat server's call routes (`/user/rtc/…`) as the user signed in, and returns
 * its answer. Throws ServerError when the server turns it down (`check` may throw first, for an
 * answer its caller tells apart), and `failure` when there is no answer to read; gives up after
 * `timeout` ms.
 */
export async function postRTC (session: Session, url: string, route: string, body: unknown, { failure, timeout = 8000, check, request = fetch }: {
  failure: MessageKey
  timeout?: number
  check?: (answer: Answer) => void
  request?: typeof fetch
}): Promise<Answer> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeout)
  try {
    const response = await request(`${url.replace(/\/$/, '')}/user/rtc/${route}`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', token: session.chatToken || '', operationID: `rtc-${route}-${Date.now()}` },
      body: JSON.stringify(body),
    })
    const answer = await response.json() as Answer
    check?.(answer)
    if (!response.ok || answer.errCode !== 0)
      throw answer?.errCode ? new ServerError(answer, response.status) : new ProductError(failure)
    return answer
  } finally {
    clearTimeout(timer)
  }
}
