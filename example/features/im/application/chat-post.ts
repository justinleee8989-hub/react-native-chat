import { defaultConfig } from '../config'
import { ProductError, ServerError } from '../shared/product-error'

/**
 * Posts to one of the chat server's signed-out routes (app versions, update reports) and returns
 * its data. Throws ServerError when the server turns it down, and gives up after 15 seconds.
 */
export async function postChat<T> (path: string, body: unknown): Promise<T | null> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await fetch(`${defaultConfig.chat.replace(/\/$/, '')}${path}`, {
      method: 'POST', signal: controller.signal,
      headers: { 'Content-Type': 'application/json', operationID: `app-${Date.now()}` },
      body: JSON.stringify(body),
    })
    const result = await response.json() as { errCode?: unknown, data?: T }
    if (!result || typeof result.errCode !== 'number')
      throw new ProductError('error.badResponse')
    if (!response.ok || result.errCode)
      throw new ServerError(result, response.status)
    return result.data ?? null
  } finally {
    clearTimeout(timeout)
  }
}
