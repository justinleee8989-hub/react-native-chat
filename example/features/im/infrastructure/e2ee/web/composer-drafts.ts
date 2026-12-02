import { validEncryptionConversation, validEncryptionID } from '../../../e2ee/identity.ts'

/** Account-owned memory only. No browser storage, SDK draft API or cloud sync. */
export function createWebComposerDrafts (self: string, current: () => boolean) {
  const drafts = new Map<string, { text: string, mentions: string[] }>()
  let active = true
  const check = (userID: string, conversationID: string) => {
    if (!active || !current() || userID !== self || !validEncryptionConversation(conversationID))
      throw new Error('The signed-in account changed')
  }
  const save = (id: string, text: string, mentions: string[]) => {
    if (!text && !mentions.length) {
      drafts.delete(id)
      return
    }
    if (!drafts.has(id) && drafts.size >= 100)
      throw new Error('Too many unfinished encrypted drafts')
    drafts.set(id, { text, mentions })
  }
  return {
    read (userID: string, id: string) {
      check(userID, id)
      return drafts.get(id)?.text ?? ''
    },
    write (userID: string, id: string, text: string) {
      check(userID, id)
      if (typeof text !== 'string' || text.length > 65536)
        throw new Error('Encrypted draft is too large')
      save(id, text, drafts.get(id)?.mentions ?? [])
    },
    mentions (userID: string, id: string) {
      check(userID, id)
      return [...(drafts.get(id)?.mentions ?? [])]
    },
    writeMentions (userID: string, id: string, ids: string[]) {
      check(userID, id)
      if (!Array.isArray(ids) || ids.length > 1000 || !ids.every(validEncryptionID))
        throw new Error('Invalid encrypted draft mentions')
      save(id, drafts.get(id)?.text ?? '', [...new Set(ids)])
    },
    clear (userID: string, id: string) {
      check(userID, id)
      drafts.delete(id)
    },
    clearAll () {
      drafts.clear()
    },
    dispose () {
      active = false
      drafts.clear()
    },
  }
}
