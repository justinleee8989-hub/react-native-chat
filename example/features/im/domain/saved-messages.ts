import type { Translate } from '../i18n/translate.ts'
import type { Conversation } from './types'

/** 收藏夹 is the chat with oneself: what is saved from other chats lands there, and notes too. */
export function isSavedConversation (conversation: Pick<Conversation, 'userID' | 'groupID'>, selfID?: string) {
  return !!selfID && !conversation.groupID && conversation.userID === selfID
}

/** The chat with oneself, named 收藏夹 rather than after oneself. */
export function savedConversation<T extends Conversation | undefined> (conversation: T, selfID: string | undefined, tr: Translate): T {
  return conversation && isSavedConversation(conversation, selfID) ? { ...conversation, showName: tr('saved.title') } : conversation
}
