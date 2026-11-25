import type { Conversation, IMMessage } from './types'

/**
 * 自动删除消息 in a conversation. The time is the conversation's own (OpenIM's msg destruct, set for
 * everyone in it by the chat server); whoever sets it sends this notice so that everyone sees it.
 */

// Wire format other clients match: never shown, never translated.
const prefix = '[XIM 自动删除] ' // i18n-ignore

export function parseAutoDeleteNotice (text: string): { seconds: number } | undefined {
  if (!text.startsWith(prefix))
    return
  try {
    const value = JSON.parse(text.slice(prefix.length))
    if (Number.isInteger(value?.seconds) && value.seconds >= 0)
      return { seconds: value.seconds }
  } catch { /* Ordinary messages are not auto-delete notices. */ }
}

export function formatAutoDeleteNotice (seconds: number) {
  return prefix + JSON.stringify({ seconds })
}

/** The conversation's auto-delete time in seconds, 0 when off. */
export function conversationAutoDelete (conversation?: Pick<Conversation, 'isMsgDestruct' | 'msgDestructTime'>) {
  return conversation?.isMsgDestruct && conversation.msgDestructTime && conversation.msgDestructTime > 0 ? conversation.msgDestructTime : 0
}

/**
 * The messages still within the conversation's auto-delete time. The server removes older ones
 * only on its next sweep, so until then they are hidden here. A message not sent yet stays.
 */
export function unexpiredMessages (messages: IMMessage[], seconds: number, now: number) {
  if (!seconds)
    return messages
  const oldest = now - seconds * 1000
  const kept = messages.filter(message => !message.sendTime || message.sendTime >= oldest)
  return kept.length === messages.length ? messages : kept
}
