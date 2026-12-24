import type { Session } from '../domain/types'
import { ProductError } from '../shared/product-error.ts'
import { postRTC } from './rtc-post.ts'
export async function requestCallToken (session: Session, room: string, baseURL: string, request: typeof fetch = fetch) {
  if (!session.chatToken)
    throw new ProductError('call.signInFirst')
  const { data } = await postRTC(session, baseURL, 'get_token', { room, identity: session.userID }, { failure: 'call.noToken', timeout: 15000, request })
  if (!data?.token || !data?.serverUrl)
    throw new ProductError('call.noToken')
  return data as { token: string, serverUrl: string }
}
