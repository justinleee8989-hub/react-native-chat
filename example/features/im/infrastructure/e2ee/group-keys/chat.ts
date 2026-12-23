import { directConversationID, messageConversationID } from '../../../domain/conversation-id.ts'
import { forwardOriginOf } from '../../../domain/forward-origin.ts'
import type { Conversation, EncryptedAttachmentDescriptor, IMMessage } from '../../../domain/types.ts'
import { encryptedReplyOf } from '../../../e2ee/encrypted-reply.ts'
import { validEncryptionConversation, validEncryptionID } from '../../../e2ee/identity.ts'
import { messageContent, parseEncryptedContent, type EncryptedContent, type PreparedMessage } from '../../../e2ee/message-content.ts'
import { parseMessageControl } from '../../../e2ee/message-control.ts'
import { projectEncryptedContent } from '../../../e2ee/message-projection.ts'
import { orderPending } from '../../../e2ee/pending-content.ts'
import { structuredContentOf } from '../../../e2ee/structured-content.ts'
import { ProductError } from '../../../shared/product-error.ts'
import { envelopeFormat } from './envelope.ts'
import type { GroupKeys } from './group-keys.ts'
import { createOperationLifetime } from './operation-lifetime.ts'

/** The OpenIM SDK calls a send needs, in the Web SDK's `{ data }` shape (native adapts to it). */
export interface DeliverySDK {
  getSelfUserInfo: () => Promise<{ data?: { userID?: string } }>
  findMessageList: (options: { conversationID: string, clientMsgIDList: string[] }[]) => Promise<{ data: { findResultItems?: { conversationID?: string, messageList?: any[] }[], searchResultItems?: { conversationID?: string, messageList?: any[] }[] } }>
  createCustomMessage: (options: { data: string, extension: string, description: string }) => Promise<{ data: any }>
  sendMessage: (options: { recvID: string, groupID: string, message: any, offlinePushInfo: any }) => Promise<{ data: any }>
}

/** The peer of a direct conversation, or undefined for a group. */
export function conversationPeer (conversation: Pick<Conversation, 'conversationID' | 'userID' | 'groupID'>, self: string) {
  if (!validEncryptionID(self) || !validEncryptionConversation(conversation.conversationID))
    throw new Error('Invalid encrypted conversation')
  if (conversation.groupID) {
    if (conversation.conversationID !== `sg_${conversation.groupID}`)
      throw new Error('Invalid encrypted group')
    return undefined
  }
  if (!validEncryptionID(conversation.userID) || conversation.conversationID !== directConversationID(self, conversation.userID))
    throw new Error('Invalid encrypted peer')
  return conversation.userID
}

/** The text body of a protected draft, before it is sealed. */
export function prepareText (message: IMMessage): PreparedMessage {
  const quoteElem = message.contentType === 114 ? message.quoteElem : undefined
  const content = structuredContentOf(message)
  const text = content ? ('text' in content ? content.text : '') : quoteElem?.text ?? message.textElem?.content
  const quote = encryptedReplyOf(message)
  if (!content && (!text?.trim() || (message.contentType !== 101 && !quote)))
    throw new ProductError('e2ee.messageUnsupported')
  return { clientMsgID: message.clientMsgID, createTime: message.createTime ?? message.sendTime, text: text ?? '',
    ...(content ? { content } : {}), ...(quote ? { quote } : {}), ...(message.encryptedForward ? { forward: true as const } : {}),
  }
}

/** Messages waiting to be sent, kept as plaintext drafts sealed at rest (design §12.3): they
 * are encrypted only when sent, with the version current then. */
export interface OutboxStore {
  put: (conversationID: string, message: IMMessage) => Promise<void>
  remove: (conversationID: string, messageID: string) => Promise<void>
  list: (conversationID: string) => Promise<IMMessage[]>
}

interface Options {
  self: string
  current: () => boolean
  keys: () => Promise<GroupKeys>
  outbox: OutboxStore
  sdk: () => Promise<DeliverySDK>
  notification: string
  /** Encrypts and uploads a selected file; its descriptor travels inside the message body. */
  upload: (message: IMMessage) => Promise<EncryptedAttachmentDescriptor>
}

const maximumBody = 512 * 1024
/** As chat's limit on an edit's text. */
export const maximumEditLength = 10000

/** An edit is sealed under its own context, so neither a message body nor another message's
 * edit can be passed off as it. */
const editContext = (target: string) => `edit/${target}`

/** Product-facing messages on group keys. OpenIM only ever stores the sealed envelope. */
export function createGroupKeyChat ({ self, current, keys, outbox, sdk: loadSDK, notification, upload }: Options) {
  const lifetime = createOperationLifetime()
  const check = () => {
    if (!current())
      throw new ProductError('session.changedResend')
  }
  // Sends the user stopped (✕ on an uploading attachment), by clientMsgID. A running upload cannot be
  // stopped, but the message is not sent after it: it stays in the outbox, failed, with its retry.
  const canceled = new Set<string>()
  const checkNotCanceled = (clientMsgID: string) => {
    if (canceled.delete(clientMsgID))
      throw new ProductError('send.canceled')
  }
  const destination = (conversation: Pick<Conversation, 'conversationID' | 'userID' | 'groupID'>) => {
    const peer = conversationPeer(conversation, self)
    return { conversationID: conversation.conversationID, recvID: peer ?? '', groupID: peer ? '' : conversation.conversationID.slice(3) }
  }
  const contentOf = (message: IMMessage): EncryptedContent => {
    const reply = encryptedReplyOf(message) ? { reply: encryptedReplyOf(message) } : {}
    if (message.encryptedForward && message.encryptedAttachment)
      return { type: 'forward', media: message.encryptedAttachment, ...reply }
    if (message.encryptedAttachment) {
      const kind = message.encryptedAttachment.kind
      if (!kind)
        throw new ProductError('e2ee.messageUnsupported')
      return { type: kind, media: message.encryptedAttachment, ...reply }
    }
    return messageContent(prepareText(message))
  }
  const bodyOf = (message: IMMessage) => {
    const timestamp = message.createTime ?? message.sendTime
    if (!Number.isSafeInteger(timestamp) || timestamp <= 0)
      throw new Error('Invalid encrypted message timestamp')
    const origin = forwardOriginOf(message)
    const payload = { v: 1, id: message.clientMsgID, ...contentOf(message), ...(origin ? { origin } : {}), ts: timestamp }
    parseEncryptedContent(payload)
    const bytes = new TextEncoder().encode(JSON.stringify(payload))
    if (bytes.byteLength > maximumBody)
      throw new Error('Encrypted message body is too large')
    return bytes
  }

  const receive = async (input: IMMessage, expectedConversationID?: string): Promise<IMMessage> => {
    const message = structuredClone(input)
    check()
    if (message.contentType !== 110 || !message.customElem)
      return message
    const format = envelopeFormat(message.customElem.data)
    if (format === undefined)
      return message
    if (format !== 2 || !message.sendID)
      throw new Error('Unsupported encrypted message')
    const conversationID = messageConversationID(message, self) ?? ''
    if (!conversationID || (expectedConversationID !== undefined && expectedConversationID !== conversationID))
      throw new Error('Encrypted message escaped its destination')
    const groupKeys = await keys()
    check()
    const plaintext = await groupKeys.open({ data: message.customElem.data, conversationID, senderID: message.sendID, messageID: message.clientMsgID, sentAt: message.sendTime })
    check()
    try {
      const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext))
      if (payload?.id !== message.clientMsgID)
        throw new Error('Authenticated message ID changed')
      return projectEncryptedContent(message, parseEncryptedContent(payload), self)
    } finally {
      plaintext.fill(0)
    }
  }

  /** A queued file is uploaded once; the outbox then keeps the descriptor instead of the file. */
  const uploaded = async (message: IMMessage, conversationID: string) => {
    if (!message.protectedUpload)
      return message
    const media = await upload(message)
    check()
    const next = { ...message, protectedUpload: undefined, encryptedAttachment: media }
    await outbox.put(conversationID, next)
    return next
  }
  const deliver = async (input: IMMessage, conversation: Conversation) => {
    const target = destination(conversation)
    const sdk = await loadSDK()
    check()
    if ((await sdk.getSelfUserInfo()).data?.userID !== self)
      throw new Error('OpenIM is signed into another account')
    // A retry after OpenIM already took the message: use that copy.
    const found = (await sdk.findMessageList([{ conversationID: target.conversationID, clientMsgIDList: [input.clientMsgID] }])).data
    check()
    const sent = [...(found.findResultItems ?? found.searchResultItems ?? [])].filter(item => item?.conversationID === target.conversationID)
      .flatMap(item => item.messageList ?? []).find(item => item?.clientMsgID === input.clientMsgID && item.sendID === self && item.status === 2)
    if (sent)
      return sent as unknown as IMMessage
    checkNotCanceled(input.clientMsgID)
    const message = await uploaded(input, target.conversationID)
    checkNotCanceled(input.clientMsgID)
    const body = bodyOf(message)
    let envelope: Awaited<ReturnType<GroupKeys['seal']>>
    try {
      envelope = await (await keys()).seal(target.conversationID, message.clientMsgID, body)
    } finally {
      body.fill(0)
    }
    check()
    const custom = (await sdk.createCustomMessage({ data: '{}', extension: '', description: '' })).data
    check()
    const result = (await sdk.sendMessage({
      recvID: target.recvID, groupID: target.groupID,
      message: { ...custom, clientMsgID: message.clientMsgID, ...envelope },
      // The server's notification says only that something came (in the receiver's language); `ex`
      // is the conversation it opens (`push-notice.ts`), as both sides name it.
      offlinePushInfo: { title: notification, desc: notification, ex: JSON.stringify({ conversationID: target.conversationID }), iOSPushSound: 'default', iOSBadgeCount: true },
    })).data
    check()
    if (result.clientMsgID !== message.clientMsgID || result.sendID !== self || result.status !== 2)
      throw new Error('OpenIM did not confirm encrypted message delivery')
    return result as unknown as IMMessage
  }

  const operations = {
    async stage (message: IMMessage, conversation: Conversation) {
      const fixed = structuredClone(message)
      const target = destination(conversation)
      if (fixed.encryptedPending)
        return
      // Validate now so an unsendable draft fails before it is queued. A selected file is
      // encrypted and uploaded only when it is sent.
      if (!fixed.protectedUpload)
        bodyOf(fixed).fill(0)
      await outbox.put(target.conversationID, { ...fixed, encryptedPending: undefined })
      check()
    },
    receive,
    async send (message: IMMessage, conversation: Conversation) {
      canceled.delete(message.clientMsgID)
      const fixed = structuredClone(message)
      const target = destination(conversation)
      await operations.stage(fixed, conversation)
      const queued = (await outbox.list(target.conversationID)).find(item => item.clientMsgID === fixed.clientMsgID) ?? fixed
      const sent = await deliver(queued, conversation)
      await outbox.remove(target.conversationID, fixed.clientMsgID)
      check()
      return { ...await receive(sent, target.conversationID), encryptedPending: undefined }
    },
    async retryPending (message: IMMessage, conversation: Conversation) {
      canceled.delete(message.clientMsgID)
      const target = destination(conversation)
      const queued = (await outbox.list(target.conversationID)).find(item => item.clientMsgID === message.clientMsgID)
      if (!queued)
        throw new Error('The pending message is gone')
      const sent = await deliver(queued, conversation)
      await outbox.remove(target.conversationID, queued.clientMsgID)
      check()
      return { ...await receive(sent, target.conversationID), encryptedPending: undefined }
    },
    async pendingMessages (conversation: Conversation): Promise<IMMessage[]> {
      const target = destination(conversation)
      const queued = await outbox.list(target.conversationID)
      check()
      return orderPending(queued.map(item => ({ ...item, sendID: self, status: 3, encryptedPending: true as const, encryptedText: true as const })))
    },
    /** The sealed body of an edit to the author's own message, kept by chat beside the message
     * (never sent as a message: it would count as unread and be pushed). */
    async sealEdit (conversation: Conversation, target: string, text: string) {
      const { conversationID } = destination(conversation)
      if (!target || target.length > 128 || !text.trim() || text.length > maximumEditLength)
        throw new ProductError('extras.cantEdit')
      const body = new TextEncoder().encode(JSON.stringify({ v: 1, type: 'edit', target, text }))
      try {
        const envelope = await (await keys()).seal(conversationID, editContext(target), body)
        check()
        return envelope.customElem.data
      } finally {
        body.fill(0)
      }
    },
    /** The text of an edit chat keeps for `source`, verified as sealed by its author's device at
     * `at` (chat's edit time). */
    async openEdit (conversationID: string, source: Pick<IMMessage, 'clientMsgID' | 'sendID'>, sealed: string, at: number) {
      if (!validEncryptionConversation(conversationID) || !source.sendID || !Number.isSafeInteger(at) || at <= 0)
        throw new Error('Invalid encrypted edit')
      const plaintext = await (await keys()).open({ data: sealed, conversationID, senderID: source.sendID, messageID: editContext(source.clientMsgID), sentAt: at })
      check()
      try {
        const control = parseMessageControl(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(plaintext)))
        if (control?.type !== 'edit' || control.target !== source.clientMsgID || control.text.length > maximumEditLength)
          throw new Error('Invalid encrypted edit')
        return control.text
      } finally {
        plaintext.fill(0)
      }
    },
    async admitMembers (groupID: string) {
      await (await keys()).admit(`sg_${groupID}`)
      check()
    },
    /** Fetch this account's copies; after a member change (or a member's account reset), also
     * bring the key in line with the members, so it never waits for the next message someone sends. */
    async synchronize (conversation: Conversation, membershipChanged = false) {
      const { conversationID } = destination(conversation)
      const groupKeys = await keys()
      await groupKeys.refresh(conversationID)
      check()
      if (membershipChanged) {
        await groupKeys.reconcile(conversationID)
        check()
      }
    },
  }
  const wrap = <A extends unknown[], R>(work: (...args: A) => Promise<R>) => (...args: A) => {
    const captured = structuredClone(args)
    return lifetime.run(() => work(...captured))
  }
  return {
    stage: wrap(operations.stage),
    receive: wrap(operations.receive),
    send: wrap(operations.send),
    /** Stops a send before its message goes out (see `canceled`). */
    cancel: (clientMsgID: string) => {
      canceled.add(clientMsgID)
    },
    retryPending: wrap(operations.retryPending),
    pendingMessages: wrap(operations.pendingMessages),
    sealEdit: wrap(operations.sealEdit),
    openEdit: wrap(operations.openEdit),
    admitMembers: wrap(operations.admitMembers),
    synchronize: wrap(operations.synchronize),
    quiesce: lifetime.close,
    /** After a reconnect (`GroupKeys.forgetStates`). */
    reconnected: async () => (await keys()).forgetStates(),
  }
}
