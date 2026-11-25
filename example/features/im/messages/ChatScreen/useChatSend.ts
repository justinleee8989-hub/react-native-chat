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
  setReply: (reply: ReplyMessage | null) => void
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
          void composer
            .sendWithDraft(shown => sendQuote(id, message.text, String(message.replyMessage!._id), () => {
              inChat = true
              shown()
            }))
            .catch(error => {
              if (!inChat)
                setReply(message.replyMessage || null)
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
