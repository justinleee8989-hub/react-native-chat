import { messageConversationID } from '../domain/conversation-id.ts'
import type { IMClient, IMMessage } from '../domain/types'
import type { Runtime } from './runtime'

/** After a failed open, the waits before trying again; then only a key sync or a reconnect tries. */
export const REOPEN_DELAYS = [2000, 5000, 15000, 30000, 60000]

/**
 * Messages shown as 这条消息暂时无法显示 because opening them failed: their group key or the sender's
 * devices could not be fetched, which a moment of bad network is enough for. One that failed its
 * signature or decryption check (`unverified`) stays as it is. They are opened again
 * a few times as time passes, and whenever the chat's key is fetched or the connection comes back.
 * The connection does not have to drop for a fetch to fail, and without it nothing else would
 * fetch the messages again: they stayed unreadable until the chat was opened again.
 */
export function createUnavailableRetry (
  client: IMClient,
  runtime: Runtime,
  current: () => boolean,
  opened: (conversationID: string) => void = () => {},
  delays = REOPEN_DELAYS
) {
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  // The next wait of each chat's tries. A key sync or a reconnect tries at once without starting
  // the waits over, so a chat whose messages keep failing still runs out of them.
  const attempts = new Map<string, number>()
  const running = new Map<string, Promise<void>>()
  const unavailable = (id: string) => (runtime.state.messages[id] || [])
    .filter(message => message.encryptedUnavailable === true && message.contentType === 110 && !!message.customElem)

  const reopen = (id: string): Promise<void> => {
    const existing = running.get(id)
    if (existing)
      return existing
    const work = (async () => {
      const rows = unavailable(id)
      if (!rows.length || !client.reopenProtected || !current())
        return
      const result = await client.reopenProtected(rows.map(message => ({ ...message, encryptedUnavailable: undefined })), id)
      if (!current())
        return
      const done = result.filter(message => !message.encryptedUnavailable)
      if (!done.length)
        return
      // Still unavailable in state unless something newer (a revoke, a history page) replaced it.
      const still = new Set(unavailable(id).map(message => message.clientMsgID))
      const replacing = done.filter(message => still.has(message.clientMsgID)).map(message => ({ encryptedUnavailable: undefined, ...message }))
      if (replacing.length) {
        attempts.delete(id)
        runtime.addMessages(id, replacing)
        opened(id)
      }
    })().finally(() => running.delete(id))
    running.set(id, work)
    return work
  }

  const cancel = (id: string) => {
    clearTimeout(timers.get(id))
    timers.delete(id)
  }

  /** Tries the conversation's unavailable messages again after its next wait, until none is left. */
  const schedule = (id: string) => {
    const attempt = attempts.get(id) ?? 0
    if (timers.has(id) || attempt >= delays.length || !current())
      return
    timers.set(id, setTimeout(() => {
      timers.delete(id)
      attempts.set(id, attempt + 1)
      void reopen(id).catch(() => {}).then(() => {
        if (current() && unavailable(id).length)
          schedule(id)
      })
    }, delays[attempt]))
  }

  /** The chat's key was just fetched, or the connection is back: try now, and on with the waits if still failing. */
  const now = async (id: string) => {
    cancel(id)
    if (!unavailable(id).length)
      return
    // A failure here is the same failure: the messages say so, and the later tries take it on.
    await reopen(id).catch(() => {})
    if (current() && unavailable(id).length)
      schedule(id)
  }

  return {
    /** Messages just arrived: those that could not be opened are tried again later. */
    received (messages: IMMessage[]) {
      const self = runtime.state.session?.userID || ''
      for (const message of messages) {
        const id = message.encryptedUnavailable === true ? messageConversationID(message, self) : undefined
        // New failures get the waits again.
        if (id && !timers.has(id)) {
          attempts.delete(id)
          schedule(id)
        }
      }
    },
    now,
    /** Every loaded chat with messages that could not be opened: the connection is back. */
    all () {
      for (const id of Object.keys(runtime.state.messages))
        if (unavailable(id).length)
          void now(id)
    },
    dispose () {
      for (const id of [...timers.keys()])
        cancel(id)
      attempts.clear()
    },
  }
}
