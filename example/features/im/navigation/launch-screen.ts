/**
 * The system's launch screen (the mark alone) stays at least this long from the start of the app's
 * code, and on after that until the chats are ready: every cold start then looks the same - the
 * mark for a moment, then the chats - however soon its data is there. Handed over earlier, a start
 * ready in half a second and one ready in one and a half looked different, and the second showed
 * the startup page for a moment in between.
 */
export const LAUNCH_SCREEN_MIN_MS = 1000

// When this module ran: the app's code starts with the root layout, which imports it.
const startedAt = Date.now()

/** How much longer the launch screen has to stay, at least. */
export function launchScreenMinLeft (now = Date.now()) {
  return Math.max(0, startedAt + LAUNCH_SCREEN_MIN_MS - now)
}
