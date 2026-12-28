/**
 * The OpenIM server's token errors (open-im-server pkg/common/servererrs/code.go): 1501 expired,
 * 1502 invalid, 1503 malformed, 1504 not valid yet, 1505 unknown, 1506 kicked (signed in
 * elsewhere), 1507 not exist (revoked).
 *
 * The token problems mostly arrive as SDK events, which sign out already. This catches the SDK
 * login itself failing with one: any other failure is taken as the network and keeps the user in
 * the app reconnecting, so a dead token must not be read that way, or the app would retry forever.
 * Only these explicit codes count; anything uncertain still keeps the saved login.
 */
const INVALID_SESSION_CODES = new Set([1501, 1502, 1503, 1504, 1505, 1506, 1507])

/**
 * Whether a server's `errCode` is one of these token errors (the chat server uses the same). Only a
 * number counts: both servers send one, and anything else in a reply is malformed, not a refusal.
 */
export function isSessionErrorCode (code: unknown) {
  return typeof code === 'number' && INVALID_SESSION_CODES.has(code)
}

export function isInvalidSDKLoginError (error: unknown) {
  if (!error || typeof error !== 'object')
    return false
  const value = error as { code?: unknown, errCode?: unknown }
  const code = value.errCode ?? value.code
  // The SDK hands the server's code on as a string ('1501') as well as a number.
  return isSessionErrorCode(typeof code === 'string' && /^\d{1,10}$/.test(code) ? Number(code) : code)
}
