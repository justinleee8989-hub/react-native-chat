import { parseCallInvitation } from '../calls/invitation'
import { messageCallSignal } from '../calls/message-projection'
import { belongsToConversation } from '../domain/model'
import type { Conversation, IMMessage } from '../domain/types'
import { valueStore } from '../shared/value-store'
import type { Runtime } from './runtime'

/**
 * 消息通知 → App 内提醒: the newest message that arrived while the app is open and its chat is not,
 * shown at the top of the screen for a moment.
 */
export interface InAppNotice {
  key: string
  conversation: Conversation
  message: IMMessage
}

const current = valueStore<InAppNotice | null>(null)
let globalMuted = false
let seq = 0
let hideTimer: ReturnType<typeof setTimeout> | undefined
const shownFor = 3500

/** 全局免打扰, as the account last reported it: on, nothing is announced. */
export function setNoticeGlobalMuted (muted: boolean) {
  globalMuted = muted
}

export function showInAppNotice (notice: Omit<InAppNotice, 'key'>) {
  clearTimeout(hideTimer)
  seq += 1
  current.set({ ...notice, key: String(seq) })
  hideTimer = setTimeout(dismissInAppNotice, shownFor)
}
export function dismissInAppNotice () {
  clearTimeout(hideTimer)
  current.set(null)
}
export const useInAppNotice = current.useValue

// Signing in, the SDK hands over what it syncs as new messages too; only something said just now
// is news.
const fresh = 60_000

function worthAnnouncing (message: IMMessage, self: string) {
  if (message.sendID === self || message.contentType >= 1000 || message.contentType === 2101)
    return false
  if (Date.now() - message.sendTime > fresh)
    return false
  // A call is said by its own pages while it rings and runs; its record is no news, except a call
  // here that went unanswered. Its record arrives while the call page still covers the chat, the
  // chat then not the active one: 通话已结束 popped up over the very chat (2026-12-18).
  const signal = messageCallSignal(message)
  if (signal)
    return signal.kind === 'missed' && signal.version === 2 && signal.callee === self
  return !parseCallInvitation(message.textElem?.content || '')
}

/**
 * Messages that arrive now. The SDK can report a message before the conversation it opens, so a
 * message whose conversation is not known yet is looked up again a moment later.
 */
export function announceMessages (messages: IMMessage[], runtime: Runtime, retry = true) {
  const self = runtime.state.session?.userID
  if (!self || globalMuted)
    return
  const message = [...messages].reverse().find(item => worthAnnouncing(item, self))
  if (!message)
    return
  const conversation = runtime.state.conversations.find(item => belongsToConversation(message, item, self))
  if (!conversation) {
    if (retry)
      setTimeout(() => announceMessages([message], runtime, false), 600)
    return
  }
  if (conversation.conversationID === runtime.activeID || (conversation.recvMsgOpt ?? 0) !== 0)
    return
  showInAppNotice({ conversation, message })
}
