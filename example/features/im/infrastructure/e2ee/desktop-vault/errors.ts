/**
 * The error messages the desktop vault sends the page, shared by the vault (vault.ts) and the page
 * (web/desktop-vault-client.ts) without pulling the vault into the page. desktop/e2ee/vault-host.cjs
 * and vault-process.mjs pass these on by the same text.
 */

/** The user said no in the system dialog. */
export const declined = 'Declined'

/** The system keyring refused or did not answer (a Keychain prompt declined or stuck, vault-host.cjs). */
export const keyringUnavailable = 'Keyring'

/** A chat server error the vault met on the page's behalf, as the message that carries it. */
export const requestFailure = (code: number) => `Request:${code}`

/** The chat server error code a `requestFailure` message carries, or undefined for any other message. */
export function requestFailureCode (message: string): number | undefined {
  const code = /^Request:(\d{1,10})$/.exec(message)?.[1]
  return code === undefined ? undefined : Number(code)
}
