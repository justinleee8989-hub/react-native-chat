import type { HeldMessage, MessageOutbox } from '../../application/messaging'
import { requireUnprotectedMessage } from '../../e2ee/protected-message.ts'

const prefix = 'im-message-outbox:v1:'
const scopeKey = (scope: string) => `${prefix}${encodeURIComponent(scope)}:`

// A message is a little JSON: kept with the drafts in localStorage, not with the attachments' files.
export const messageOutbox: MessageOutbox = {
  async load (scope) {
    const records: HeldMessage[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      const value = key?.startsWith(scopeKey(scope)) ? localStorage.getItem(key) : null
      if (value !== null)
        records.push(JSON.parse(value) as HeldMessage)
    }
    return records
  },
  async save (scope, held) {
    requireUnprotectedMessage(held.message)
    localStorage.setItem(`${scopeKey(scope)}${held.message.clientMsgID}`, JSON.stringify(held))
  },
  async remove (scope, clientMsgID) {
    localStorage.removeItem(`${scopeKey(scope)}${clientMsgID}`)
  },
}
