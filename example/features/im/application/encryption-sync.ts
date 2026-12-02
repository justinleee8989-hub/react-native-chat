import type { Conversation, IMClient } from '../domain/types'

/** Coalesce bursty SDK hints; every run fetches authoritative state before changing group keys. */
export function createEncryptionSync (
  client: IMClient,
  current: () => boolean,
  conversation: (id: string) => Conversation | undefined
) {
  const pending = new Map<string, { changed: boolean, again: boolean, work: Promise<void> }>()
  const membershipDirty = new Set<string>()
  const deferred = new Set<string>()
  const synchronize = (id: string, membershipChanged: boolean): Promise<void> => {
    if (!current() || !client.synchronizeProtectedConversation)
      return Promise.resolve()
    const existing = pending.get(id)
    if (existing) {
      existing.changed ||= membershipChanged
      existing.again = true
      return existing.work
    }
    const state = { changed: membershipChanged || membershipDirty.has(id), again: true, work: Promise.resolve() }
    state.work = Promise.resolve().then(async () => {
      while (state.again && current()) {
        const selected = conversation(id)
        if (!selected) {
          // SDK hints may arrive before the conversation catalogue. Preserve
          // only the requirement; a hint alone never creates or opens a group.
          if (state.changed || membershipDirty.has(id)) {
            membershipDirty.add(id)
            deferred.add(id)
          }
          return
        }
        deferred.delete(id)
        if (!client.protectsLocalOutbox?.(selected)) {
          membershipDirty.delete(id)
          return
        }
        state.again = false
        const changed = state.changed
        state.changed = false
        if (changed)
          membershipDirty.add(id)
        try {
          await client.synchronizeProtectedConversation!(selected, changed)
        } catch (error) {
          if (!state.again || !current())
            throw error
          // A newer hint has already arrived. Do not lose it when this pass
          // fails, and preserve the stronger membership refresh requirement.
          state.changed ||= changed
          continue
        }
        if (changed)
          membershipDirty.delete(id)
      }
    }).finally(() => pending.delete(id))
    pending.set(id, state)
    return state.work
  }
  let resuming: Promise<void> | undefined
  let again = false
  const resume = (report: (error: unknown) => void): Promise<void> => {
    if (!current() || !deferred.size)
      return Promise.resolve()
    again = true
    if (resuming)
      return resuming
    resuming = Promise.resolve().then(async () => {
      while (again && current()) {
        again = false
        for (const id of [...deferred]) {
          if (!current())
            return
          if (!conversation(id))
            continue
          try {
            await synchronize(id, false)
          } catch (error) {
            if (current())
              report(error)
          }
        }
      }
    }).finally(() => {
      resuming = undefined
    })
    return resuming
  }
  return { synchronize, resume }
}

export function createAccountEncryptionSync (
  synchronize: (id: string, changed: boolean) => Promise<void>,
  conversationIDs: () => string[],
  current: () => boolean,
  report: (error: unknown) => void
) {
  let running: Promise<void> | undefined
  let again = false
  return (): Promise<void> => {
    again = true
    if (running)
      return running
    running = Promise.resolve().then(async () => {
      while (again && current()) {
        again = false
        for (const id of new Set(conversationIDs())) {
          if (!current())
            return
          try {
            await synchronize(id, true)
          } catch (error) {
            if (current())
              report(error)
          }
        }
      }
    }).finally(() => {
      running = undefined
    })
    return running
  }
}

/** Reconnection and dismissal hints share one pass, with one more pass if a
 * hint arrives during the current scan. No timer and no UI-list dependency.
 */
export function createGroupInventorySync (current: () => boolean, inspect: () => Promise<void>) {
  let running: Promise<void> | undefined
  let again = false
  return (): Promise<void> => {
    if (!current())
      return Promise.resolve()
    again = true
    if (running)
      return running
    running = Promise.resolve().then(async () => {
      while (again && current()) {
        again = false
        try {
          await inspect()
        } catch (error) {
          if (!again || !current())
            throw error
        }
      }
    }).finally(() => {
      running = undefined
    })
    return running
  }
}
