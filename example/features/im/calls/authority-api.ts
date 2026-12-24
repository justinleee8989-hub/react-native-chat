import type { Session } from '../domain/types'
import { CallServiceUnavailableError } from './errors.ts'
import { postRTC } from './rtc-post.ts'
import type { CallRequest, ServerCall } from './server-controller'
export async function callAuthority (session: Session, url: string, data: CallRequest) {
  const answer = await postRTC(session, url, 'call', data, {
    failure: 'call.unavailable',
    // FeatureDisabled: the server has no call service, which callers tell apart from a retryable failure.
    check: answer => {
      if (answer.errCode === 20201)
        throw new CallServiceUnavailableError()
    },
  })
  return (answer.data?.calls || []) as ServerCall[]
}
