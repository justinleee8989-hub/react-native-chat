import type { E2EETransport } from './api-transport.ts'

/** Tokens, account and service belong to this engine lifetime, not mutable UI state. */
export function bindAccountTransport (input: E2EETransport): E2EETransport {
  const session = { ...input.session }
  const baseURL = input.baseURL
  return {
    session,
    baseURL,
    current: () => input.current() && input.session.userID === session.userID
      && input.baseURL === baseURL && input.session.chatToken === session.chatToken && input.session.imToken === session.imToken,
  }
}

/** Throws once the account this work started for is no longer the signed-in one. */
export function assertCurrentAccount (
  auth: Pick<E2EETransport, 'current'>,
  failure: () => Error = () => new Error('The signed-in account changed')
): void {
  if (!auth.current())
    throw failure()
}
