import { reportChatTokenError } from '../../auth/chat-token.ts'
import type { Session } from '../../domain/types'

export interface E2EETransport {
  session: Session
  baseURL: string
  current: () => boolean
  /** The desktop key vault passes Electron's net.fetch (system certificates and proxy); default fetch. */
  fetch?: typeof fetch
}

export class E2EERequestError extends Error {
  readonly code: number

  constructor (code: number) {
    super('Encryption request failed')
    this.code = code
  }
}

export { decodeBytes, encodeBytes } from '../../e2ee/binary.ts'

export async function requestE2EE (auth: E2EETransport, endpoint: string, data: object) {
  if (!auth.current() || !auth.session.chatToken)
    throw new Error('The signed-in account changed')
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 15000)
  try {
    const response = await (auth.fetch ?? fetch)(`${auth.baseURL.replace(/\/$/, '')}/e2ee/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        token: auth.session.chatToken,
        operationID: `xim-e2ee-${Date.now()}`,
      },
      body: JSON.stringify(data),
      signal: controller.signal,
    })
    const result = await response.json()
    if (!auth.current())
      throw new Error('The signed-in account changed')
    if (!response.ok || result?.errCode !== 0) {
      const code = result?.errCode
      reportChatTokenError(auth.session.chatToken, code)
      throw new E2EERequestError(typeof code === 'number' && Number.isInteger(code) && code > 0 && code <= 0xffffffff ? code : 0)
    }
    return result.data
  } finally {
    clearTimeout(timer)
  }
}
