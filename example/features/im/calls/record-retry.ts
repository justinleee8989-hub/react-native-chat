// A call's chat record is one message sent again on failure, never a new one: the encrypted
// outbox keeps it under its ID, and a send OpenIM already took returns that copy.
export const RECORD_RETRY_MS = [1000, 3000]

/** Runs `send` until it succeeds, waiting `delays` between tries while `current()` holds. */
export async function retryRecord<T> (send: () => Promise<T>, current: () => boolean, delays = RECORD_RETRY_MS,
  wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await send()
    } catch (error) {
      if (attempt >= delays.length || !current())
        throw error
      await wait(delays[attempt])
      if (!current())
        throw error
    }
  }
}
