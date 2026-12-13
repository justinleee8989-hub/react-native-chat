import React from 'react'
import type { AttachmentsProps, ReplyMessage } from '@kesha-antonov/react-native-chat'
import { createAttachmentBatch, reportSendError, runAttachmentBatch, sendCard, sendLocation } from '../../application/store'
import type { Session } from '../../domain/types'
import { ProductError } from '../../shared/product-error'
import { ProductComposerMenu } from '../ProductComposerMenu'

/**
 * The composer's attachment menu. Each send reads the reply being written when it starts and
 * clears it only if it is still that one, and an attachment picked before a re-login is refused.
 */
export function chatAttachments ({ id, group, activeReply, batchSession, session, setReply, onMention }: {
  id: string
  group: boolean
  activeReply: { current: ReplyMessage | null }
  batchSession: { current: Session | undefined }
  session?: Session
  setReply: (update: (current: ReplyMessage | null) => ReplyMessage | null) => void
  onMention: () => void
}): AttachmentsProps {
  const sent = (sendingReply: ReplyMessage | null) =>
    setReply(current => (current === sendingReply ? null : current))
  const replyID = () => (activeReply.current ? String(activeReply.current._id) : undefined)
  // A picker's send is done once the message is in the chat: the picker closes, and a later failure
  // stays on that message with its own retry (and is said once). Sending again from the picker made
  // a second, identical message.
  const untilShown = (send: (shown: () => void) => Promise<void>) => new Promise<void>((resolve, reject) => {
    const sendingReply = activeReply.current
    let inChat = false
    const shown = () => {
      if (inChat)
        return
      inChat = true
      sent(sendingReply)
      resolve()
    }
    send(shown).then(shown, error => {
      if (inChat)
        reportSendError(error)
      else
        reject(error)
    })
  })
  return {
    tabs: ['gallery', 'camera', 'file'],
    renderAttachmentMenu: props => (
      <ProductComposerMenu
        {...props}
        onMention={group ? onMention : undefined}
        onLocation={location => untilShown(shown => sendLocation(id, location, replyID(), shown))}
        onCard={card => untilShown(shown => sendCard(id, card, replyID(), shown))}
      />
    ),
    isGalleryGridEnabled: false,
    onPick: async (attachments, { caption }) => {
      try {
        const sendingReply = activeReply.current
        const sourceID = sendingReply ? String(sendingReply._id) : undefined
        if (batchSession.current !== session)
          throw new ProductError('attachments.signInChangedResend')
        // Each attachment that fails is marked on its own message, with its retry; the batch's
        // first reason is said once, as for a text message (`reportSendError`).
        const batch = await createAttachmentBatch(
          id,
          attachments
            .filter(attachment => attachment.type !== 'location')
            .map(attachment => ({
              ...attachment,
              name: attachment.type === 'file' ? attachment.name : attachment.fileName,
            })),
          caption,
          sourceID
        )
        sent(sendingReply)
        await runAttachmentBatch(batch.id)
      } catch (error) {
        reportSendError(error)
      }
      return null
    },
  }
}
