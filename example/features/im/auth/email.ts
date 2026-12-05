/**
 * An email as the chat server keeps it: trimmed and in lower case, so Name@Mail.com typed (or
 * capitalized by a keyboard) is the account registered as name@mail.com. An account name that
 * is not an email is only trimmed.
 */
export const normalizeEmail = (value: string) => value.trim().toLowerCase()
export const normalizeAccount = (value: string) => value.includes('@') ? normalizeEmail(value) : value.trim()
