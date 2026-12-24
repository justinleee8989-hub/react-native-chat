import type { Conversation } from '../domain/types'

// The store emits on every message: worked out again only when the chat list itself changed.
const known = [new WeakMap<readonly Conversation[], string>(), new WeakMap<readonly Conversation[], string>()]

/**
 * The names the chats show, by user ID (one-to-one) and group ID, as JSON: a selector's result that
 * changes only with them. `oneToOne`: those of one-to-one chats only.
 */
export function chatNames (conversations: readonly Conversation[], oneToOne = false) {
  const cache = known[oneToOne ? 1 : 0]
  let names = cache.get(conversations)
  if (names === undefined) {
    names = JSON.stringify(Object.fromEntries(conversations
      .filter(item => item.showName && (oneToOne ? item.conversationType === 1 && item.userID : item.groupID || item.userID))
      .map(item => [item.groupID || item.userID, item.showName])))
    cache.set(conversations, names)
  }
  return names
}

/** The name a call goes by, its chat's if it has one (`names`: from `chatNames`). */
export const callerName = (call: { groupID?: string, peer?: string, name?: string }, names: Record<string, string>) => {
  const id = call.groupID || call.peer || ''
  return names[id] || call.name || id
}
