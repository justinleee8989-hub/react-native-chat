import { useCallback } from 'react'
import type { IMessage, ReplyMessage } from '@kesha-antonov/react-native-chat'
import { offlineStatus, useConnectionStatus } from '../../application/connection-status'
import { reportError, reportSendError, sendMedia, sendPreparedChecked, sendQuote, sendTextChecked } from '../../application/store'
import type { MessageKey } from '../../i18n'
import type { useComposerEnhancements } from '../ComposerEnhancements'
import { accessRefusal } from '../useConversationAccess'

/** Sends what the composer produced: a voice note, a quoted reply, or text with its @mentions. */
export function useChatSend ({ id, composer, accessNotice, accessError, setReply, onFirstSend }: {
  id: string
  composer: ReturnType<typeof useComposerEnhancements>
  accessNotice: MessageKey | ''
  accessError: unknown
  setReply: (update: ReplyMessage | null | ((current: ReplyMessage | null) => ReplyMessage | null)) => void
  /** Called once messages go to a conversation that had none. */
  onFirstSend?: () => void
}) {
  const offline = useConnectionStatus() === offlineStatus
  return useCallback(
    (messages: IMessage[]) => {
      if (accessNotice || accessError) {
        reportError(accessRefusal(accessNotice, accessError, offline))
        return
      }
      messages.forEach(message => {
        if (message.audio) {
          void sendMedia(
            id,
            {
              type: 'audio',
              uri: message.audio,
              duration: message.duration,
            },
            message.replyMessage ? String(message.replyMessage._id) : undefined
          ).catch(reportSendError)
        } else if (message.replyMessage) {
          // Given back only when the message never reached the chat: a failed one keeps its quote.
          let inChat = false
          const quoted = message.replyMessage
          // The composer dropped the reply bar on send, but the text stays until the message is in
          // the chat. Keep the bar until then too (same batch, so it never renders without it): the
          // composer shrinking first would drop the list and bounce it back when the message lands.
          setReply(quoted)
          void composer
            .sendWithDraft(shown => sendQuote(id, message.text, String(quoted._id), () => {
              inChat = true
              shown()
              // The new row is laid out a frame or two after it is added: the bar goes once it has.
              requestAnimationFrame(() => requestAnimationFrame(() =>
                setReply(current => (current?._id === quoted._id ? null : current))))
            }))
            .catch(error => {
              if (!inChat)
                setReply(quoted)
              reportSendError(error)
            })
        } else {
          void composer
            .sendWithDraft(async shown => {
              const selected = composer.selectedMentions.filter(member =>
                message.text.includes(`@${member.nickname}`)
              )
              if (selected.length) {
                const created = await composer.buildAtMessage(message.text, selected)
                await sendPreparedChecked(id, created, shown)
              } else {
                await sendTextChecked(id, message.text, shown)
              }
            })
            .catch(reportSendError)
        }
      })
      if (messages.length)
        onFirstSend?.()
    },
    [id, composer, accessNotice, accessError, offline, setReply, onFirstSend]
  )
}
