import { formatAutoDeleteNotice } from '../domain/auto-delete'
import type { Conversation, Session } from '../domain/types'
import { setConversationAutoDelete } from '../infrastructure/openim/account-settings-api'
import { fetchAccountProfile } from './account-profile'
import { sendTextChecked } from './store'

/**
 * Sets a conversation's 自动删除消息 time for everyone in it, then says so in the chat. Only a
 * group's owner or an admin may; the server refuses anyone else.
 */
export async function setAutoDelete (session: Session, chatURL: string, conversationID: string, seconds: number) {
  await setConversationAutoDelete(session, chatURL, conversationID, seconds)
  await sendTextChecked(conversationID, formatAutoDeleteNotice(seconds))
}

/**
 * A new conversation (its first message just sent, or a group just created) starts with the
 * user's default time, unless it already has one. The default is read fresh each time, since
 * another device may have changed it. Failing here only leaves it off.
 */
export async function startWithDefaultAutoDelete (session: Session, chatURL: string, conversation: Pick<Conversation, 'conversationID' | 'isMsgDestruct'>) {
  if (conversation.isMsgDestruct)
    return
  try {
    const seconds = (await fetchAccountProfile(session, chatURL)).autoDelete
    if (seconds)
      await setAutoDelete(session, chatURL, conversation.conversationID, seconds)
  } catch { /* The conversation keeps no auto-delete time; it can be set in its chat info. */ }
}
