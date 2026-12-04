import { bindAccountTransport } from '../account-context.ts'
import type { E2EETransport } from '../api-transport.ts'

interface OwnedSession { close: () => Promise<void> }

/** A screen never owns this lifetime. Invalidate the previous account before
 * waiting for cleanup, and retain failed close handles instead of opening a
 * second device over storage whose previous owner has not released its lock.
 */
export function createProductOwner<T extends OwnedSession> (create: (auth: E2EETransport) => T) {
  let selected: { key: string, current: () => boolean, auth: E2EETransport } | undefined
  let retained: { selection: NonNullable<typeof selected>, value: T } | undefined
  let queue: Promise<unknown> = Promise.resolve()
  const release = async () => {
    const old = retained
    if (old) {
      await old.value.close()
      if (retained === old)
        retained = undefined
    }
  }
  const serialize = <R>(work: () => Promise<R>): Promise<R> => {
    const next = queue.then(work, work)
    queue = next.then(() => {}, () => {})
    return next
  }
  return {
    /** `userID`: only that account's session. Adding an account selects its session while the
     * signed-in account keeps running; that account's messages must not go through it. */
    current: (userID?: string) => retained && retained.selection === selected && selected.current()
      && (userID === undefined || selected.auth.session.userID === userID) ? retained.value : undefined,
    acquire (input: E2EETransport): Promise<T> {
      const auth = bindAccountTransport(input)
      if (!auth.current())
        return Promise.reject(new Error('The signed-in account changed'))
      // Kept in memory only. A token refresh is a new owner even for the same ID.
      const key = JSON.stringify([auth.baseURL, auth.session.userID, auth.session.chatToken, auth.session.imToken])
      if (!selected || selected.key !== key || !selected.current()) {
        const selection = { key, current: () => selected === selection && auth.current(), auth }
        selected = selection
      }
      const selection = selected
      return serialize(async () => {
        if (!selection.current())
          throw new Error('The signed-in account changed')
        if (retained?.selection === selection)
          return retained.value
        await release()
        if (!selection.current())
          throw new Error('The signed-in account changed')
        const value = create({ ...selection.auth, current: selection.current })
        retained = { selection, value }
        return value
      })
    },
    close () {
      selected = undefined
      return serialize(release)
    },
  }
}
