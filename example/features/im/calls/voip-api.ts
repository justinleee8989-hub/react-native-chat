import type { Session } from '../domain/types'
import { postRTC } from './rtc-post.ts'

/**
 * Gives the chat service this iPhone's PushKit token (`token`), or takes it back (empty): a call's
 * pushes then come as VoIP pushes, shown in the system's call banner (`system-calls.ios.ts`).
 */
export async function registerVoIPToken (session: Session, url: string, token: string) {
  await postRTC(session, url, 'voip_token', { token }, { failure: 'call.unavailable' })
}
