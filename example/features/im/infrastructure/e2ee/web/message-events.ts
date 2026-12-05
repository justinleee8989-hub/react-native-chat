import type { Conversation, IMMessage } from '../../../domain/types.ts'
import { UnverifiedMessageError } from '../group-keys/group-keys.ts'

const messageEvents = new Set(['onRecvNewMessage', 'onRecvNewMessages', 'onRecvOfflineNewMessage', 'onRecvOfflineNewMessages'])
const conversationEvents = new Set(['onConversationChanged', 'onNewConversation'])
interface Receiver { receive: (message: IMMessage, conversationID?: string) => Promise<IMMessage> }
const unavailable = (message: IMMessage, error?: unknown): IMMessage =>
  ({ ...message, encryptedUnavailable: error instanceof UnverifiedMessageError ? 'unverified' : true })

export function createWebMessageEvents (chat: Receiver, current: () => boolean) {
  let active = true
  let queue = Promise.resolve()
  let queued = 0
  let retainedCharacters = 0
  const alive = () => active && current()
  const receive = async (message: IMMessage, id?: string) => {
    if (!alive())
      throw new Error('The signed-in account changed')
    let value: IMMessage
    try {
      value = await chat.receive(message, id)
    } catch (error) {
      value = unavailable(message, error)
    }
    if (!alive())
      throw new Error('The signed-in account changed')
    return value
  }
  const messages = async (rows: IMMessage[], id?: string) => {
    const ordered = rows.map((message, index) => ({ message, index })).sort((a, b) => (a.message.seq ?? 0) - (b.message.seq ?? 0) || a.message.sendTime - b.message.sendTime)
    const result = rows.slice()
    // Keep worker requests bounded and process old ratchets before newer ones.
    for (const { message, index } of ordered)
      result[index] = await receive(message, id)
    return result
  }
  const conversation = async (row: Conversation) => {
    if (!alive())
      throw new Error('The signed-in account changed')
    if (!row.latestMsg)
      return row
    if (row.latestMsg.length > 1024 * 1024)
      return { ...row, latestMsg: '' }
    let message: IMMessage
    try {
      message = JSON.parse(row.latestMsg)
    } catch {
      return row
    }
    if (!message || typeof message.clientMsgID !== 'string')
      return row
    const value = await receive(message, row.conversationID)
    return { ...row, latestMsg: JSON.stringify(value) }
  }
  const conversations = async (rows: Conversation[]) => {
    const result: Conversation[] = []
    for (const row of rows)
      result.push(await conversation(row))
    return result
  }
  return {
    messages,
    conversations,
    conversation,
    deliver (name: string, data: unknown, handler: (value: unknown) => void) {
      if (!alive())
        return
      if (!messageEvents.has(name) && !conversationEvents.has(name)) {
        handler(data)
        return
      }
      const rows = Array.isArray(data) ? data : [data]
      if (rows.some(row => !row || typeof row !== 'object'))
        return
      const characters = rows.reduce((sum, row) => sum + (typeof row.customElem?.data === 'string' ? row.customElem.data.length : 0) + (typeof row.latestMsg === 'string' ? row.latestMsg.length : 0), 0)
      // Ciphertext remains in the SDK/server. A saturated UI receives an
      // unavailable projection; normal conversation catch-up can recover it.
      const fallback = () => messageEvents.has(name) ? rows.map(unavailable) : rows.map(row => ({ ...row, latestMsg: '' }))
      if (queued + rows.length > 1000 || retainedCharacters + characters > 4 * 1024 * 1024) {
        const value = fallback()
        handler(Array.isArray(data) ? value : value[0])
        return
      }
      let owned: typeof rows
      try {
        owned = structuredClone(rows)
      } catch {
        return
      }
      // Only captured values survive the asynchronous boundary.
      const array = Array.isArray(data)
      const count = owned.length
      const capturedFallback = () => messageEvents.has(name) ? owned.map(unavailable) : owned.map(row => ({ ...row, latestMsg: '' }))
      queued += count
      retainedCharacters += characters
      const next = queue.then(async () => {
        if (!alive())
          return
        let result: unknown[]
        try {
          result = messageEvents.has(name) ? await messages(owned) : await conversations(owned)
        } catch {
          result = capturedFallback()
        }
        if (alive())
          handler(array ? result : result[0])
      }).finally(() => {
        queued -= count; retainedCharacters -= characters
      })
      queue = next.catch(() => {})
    },
    dispose () {
      active = false
    },
  }
}
